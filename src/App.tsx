import { useState, useEffect, useRef, FormEvent } from "react";
import { AvatarDisplay } from "./components/Avatar2D";
import { GameCanvas } from "./components/GameCanvas";
import { GameLoadingScreen } from "./components/GameLoadingScreen";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { uploadToCloudinary } from "./services/cloudinary";
import { allocateOrFindServerId, fetchOnlinePlayerCounts } from "./services/gameServerClient";
import appConfig from "./config/appConfig";
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Link,
  useNavigate,
  useParams,
  useLocation,
  useSearchParams,
  Navigate,
} from "react-router-dom";
import {
  auth,
  db,
  ensureAnonymousAuth,
  syncEncryptedUsernameAuth,
  signInWithIdentifierAndPassword,
  isNoEmailAddress,
  buildNoEmailAddress,
} from "./firebase";
import {
  onAuthStateChanged,
  GoogleAuthProvider,
  signOut,
  User,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  updateEmail,
  verifyBeforeUpdateEmail,
  sendPasswordResetEmail,
  deleteUser,
  EmailAuthProvider,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  updatePassword,
} from "firebase/auth";
import {
  doc,
  getDoc,
  setDoc,
  collection,
  onSnapshot,
  query,
  limit,
  addDoc,
  serverTimestamp,
  where,
  deleteDoc,
  updateDoc,
  runTransaction,
  orderBy,
  getDocs,
  increment,
  arrayUnion,
  deleteField,
  writeBatch,
} from "firebase/firestore";
import {
  UserProfile,
  Game,
  Avatar as AvatarType,
  ClothingItem,
  SiteBanner,
} from "./types";
import {
  LogOut,
  Plus,
  Mail,
  Settings,
  AlertCircle,
  Megaphone,
  Trash2,
  ArrowUp,
  ArrowDown,
  Palette,
  Check,
} from "lucide-react";
import { SiteBanners, getContrastTextColor } from "./components/SiteBanners";
import { ForumPage, ThreadPage } from "./components/Forum";
import { AvatarEditorPage } from "./components/AvatarEditor";
import { CatalogPage } from "./components/Catalog";
import { CreateAssetsPage } from "./components/CreateAssets";
import { AssetDetailPage } from "./components/AssetDetail";
import { PeoplePage } from "./components/People";
import { GamesPage, MobileGamesPage } from "./components/Games";
import { ProfilePage } from "./components/Profile";
import {
  PrivacyPolicy,
  TermsOfService,
  AboutUs,
  ContactUs,
} from "./components/LegalPages";
import { CustomDialogs } from "./components/CustomDialogs";
import { CreatorName } from "./components/CreatorName";
import { useLanguage } from "./contexts/LanguageContext";
import { useSettings } from "./contexts/SettingsContext";
import { formatParts, getGameThumbnail, filterBadWords, isTextAppropriateSync, validateContentName, isAccountUnder13, isAccount13Plus, isValidUrl } from "./utils";
import { MultiplayerServerList } from "./components/MultiplayerServerList";
import { DEFAULT_GUEST_AVATAR } from "./types";
import { usePWAInstall, isRunningInPwa } from "./hooks/usePWAInstall";
import { PWAPrompts } from "./components/PWAPrompts";
import { MobileAppShell, DesktopAppShell } from "./components/AppShells";
import { MobileHomePage } from "./components/MobileHomePage";

const DEFAULT_AVATAR: AvatarType = DEFAULT_GUEST_AVATAR;

const sanitizeForFirestore = (data: any): any => {
  if (data === null || typeof data !== "object") return data;
  if (Array.isArray(data)) return data.map(sanitizeForFirestore);

  const clean: any = {};
  for (const key in data) {
    if (data[key] !== undefined) {
      clean[key] = sanitizeForFirestore(data[key]);
    }
  }
  return clean;
};

export const getNextId = async (counterName: string) => {
  const counterRef = doc(db, "counters", counterName);
  try {
    return await runTransaction(db, async (transaction) => {
      const counterDoc = await transaction.get(counterRef);
      if (!counterDoc.exists()) {
        transaction.set(counterRef, { count: 1 });
        return 1;
      } else {
        const newCount = (counterDoc.data().count || 0) + 1;
        transaction.update(counterRef, { count: newCount });
        return newCount;
      }
    });
  } catch (err) {
    console.error(`Error getting next ${counterName} ID:`, err);
    return Date.now(); // Fallback to timestamp if transaction fails
  }
};

function HelpPage() {
  const { language } = useLanguage();
  const isPt = language === "pt";

  return (
    <div className="max-w-5xl mx-auto mt-4 mb-16 px-4 select-none">
      <div className="bg-white border border-gray-400 p-4 shadow-sm font-sans">
        <div
          className="bg-[#333333] text-white px-4 py-1.5 text-xs font-bold font-sans uppercase tracking-wider relative mb-4"
          style={{
            clipPath: "polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)",
            width: "100.2%",
          }}
        >
          {isPt ? "Central de Ajuda - Como Jogar" : "Help Center - How to Play"}
        </div>

        <div className="p-2 space-y-6 text-xs text-black leading-relaxed">
          {/* Intro */}
          <section className="space-y-2">
            <h2 className="text-base font-bold text-[#cc0000]">
              {isPt ? "Bem-vindo ao Brickla!" : "Welcome to Brickla!"}
            </h2>
            <p>
              {isPt
                ? "O Brickla é uma plataforma online gratuita onde você pode explorar mundos 3D criados pela comunidade, personalizar seu personagem, conversar com amigos e construir seus próprios jogos usando blocos!"
                : "Brickla is a free online platform where you can explore community-made 3D worlds, customize your character, chat with friends, and build your own games using blocks!"}
            </p>
          </section>

          <hr className="border-gray-300" />

          {/* Step-by-step How to Play */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-gray-800">
              {isPt ? "1. Como Começar a Jogar" : "1. Getting Started"}
            </h3>
            <ol className="list-decimal pl-5 space-y-1.5">
              <li>
                <span className="font-bold">
                  {isPt ? "Escolha um Jogo:" : "Pick a Game:"}
                </span>{" "}
                {isPt ? (
                  <>
                    Vá até a aba{" "}
                    <Link to="/games" className="text-blue-600 hover:underline font-bold">
                      Jogos
                    </Link>{" "}
                    no menu superior para ver os mapas disponíveis criados por outros jogadores.
                  </>
                ) : (
                  <>
                    Go to the{" "}
                    <Link to="/games" className="text-blue-600 hover:underline font-bold">
                      Games
                    </Link>{" "}
                    tab in the top menu to browse worlds created by other players.
                  </>
                )}
              </li>
              <li>
                <span className="font-bold">
                  {isPt ? "Entre em uma Partida:" : "Join a Match:"}
                </span>{" "}
                {isPt
                  ? 'Clique no jogo desejado e pressione o botão verde "Jogar" (Play). Você será conectado automaticamente a um servidor disponível ou poderá escolher um na lista de servidores.'
                  : 'Click on the game you want and press the green "Play" button. You will automatically join an available server, or you can pick one from the server list.'}
              </li>
              <li>
                <span className="font-bold">
                  {isPt ? "Crie uma Conta:" : "Create an Account:"}
                </span>{" "}
                {isPt
                  ? "Você pode jogar como Convidado (Guest), mas criando uma conta gratuita você pode usar o chat, adicionar amigos, ganhar Parts (P$), comprar itens e salvar seus próprios mapas."
                  : "You can play as a Guest, but creating a free account lets you use in-game chat, add friends, earn Parts (P$), buy items, and save your own maps."}
              </li>
            </ol>
          </section>

          <hr className="border-gray-300" />

          {/* Controls Table */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-gray-800">
              {isPt ? "2. Controles Básicos no Jogo (Teclado e Mouse)" : "2. Basic In-Game Controls (Keyboard & Mouse)"}
            </h3>
            <div className="border border-gray-300 bg-[#f9f9f9] p-3 max-w-2xl">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-6">
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">
                    W, A, S, D / {isPt ? "Setas" : "Arrows"}
                  </span>
                  <span className="text-gray-700">
                    {isPt ? "Mover Personagem" : "Move Character"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">
                    {isPt ? "Barra de Espaço" : "Spacebar"}
                  </span>
                  <span className="text-gray-700">
                    {isPt ? "Pular" : "Jump"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">
                    {isPt ? "Botão Direito do Mouse" : "Right Mouse Button"}
                  </span>
                  <span className="text-gray-700">
                    {isPt ? "Segure e arraste para girar a câmera" : "Hold & drag to rotate camera"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">
                    {isPt ? "Roda do Mouse (Scroll)" : "Mouse Wheel (Scroll)"}
                  </span>
                  <span className="text-gray-700">
                    {isPt ? "Aproximar / Afastar câmera (Zoom)" : "Camera Zoom In / Out"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">
                    {isPt ? "Botão Esquerdo do Mouse" : "Left Mouse Button"}
                  </span>
                  <span className="text-gray-700">
                    {isPt ? "Usar ferramenta / Interagir" : "Use tool / Interact"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">Shift</span>
                  <span className="text-gray-700">
                    {isPt ? "Trava do Mouse (ative nas Configurações)" : "Mouse Lock (enable in Settings)"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">
                    {isPt ? "Teclas 1, 2, 3..." : "Keys 1, 2, 3..."}
                  </span>
                  <span className="text-gray-700">
                    {isPt ? "Equipar / Desequipar ferramentas" : "Equip / Unequip tools"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1">
                  <span className="font-bold text-gray-900">Enter / /</span>
                  <span className="text-gray-700">
                    {isPt ? "Abrir Chat do Jogo" : "Open In-Game Chat"}
                  </span>
                </div>
                <div className="flex justify-between border-b border-gray-200 pb-1 sm:col-span-2">
                  <span className="font-bold text-gray-900">ESC</span>
                  <span className="text-gray-700">
                    {isPt
                      ? "Abrir Menu do Jogo (Configurações, Ajuda, Reportar ou Sair)"
                      : "Open Game Menu (Settings, Help, Report, or Leave)"}
                  </span>
                </div>
              </div>
            </div>
          </section>

          <hr className="border-gray-300" />

          {/* Avatar & Parts */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-gray-800">
              {isPt ? "3. Avatar, Catálogo e Parts (P$)" : "3. Avatar, Catalog & Parts (P$)"}
            </h3>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                <span className="font-bold">Parts (P$):</span>{" "}
                {isPt
                  ? "É a moeda virtual gratuita do Brickla. Você usa P$ para adquirir chapéus, camisetas, rostos e acessórios no Catálogo."
                  : "Brickla's free virtual currency. Use P$ to get hats, shirts, faces, and accessories in the Catalog."}
              </li>
              <li>
                <span className="font-bold">
                  {isPt ? "Personalizar Personagem:" : "Customize Character:"}
                </span>{" "}
                {isPt ? (
                  <>
                    Acesse a página{" "}
                    <Link to="/avatar" className="text-blue-600 hover:underline font-bold">
                      Avatar
                    </Link>{" "}
                    para mudar as cores do corpo do seu boneco e vestir os itens que você possui no inventário.
                  </>
                ) : (
                  <>
                    Visit the{" "}
                    <Link to="/avatar" className="text-blue-600 hover:underline font-bold">
                      Avatar
                    </Link>{" "}
                    page to change your character's body colors and equip items from your inventory.
                  </>
                )}
              </li>
            </ul>
          </section>

          <hr className="border-gray-300" />

          {/* Building */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-gray-800">
              {isPt ? "4. Construindo Seu Próprio Jogo" : "4. Building Your Own Game"}
            </h3>
            <p>
              {isPt ? (
                <>
                  Quer criar seu próprio mapa ou roupas? Clique em{" "}
                  <Link to="/create" className="text-blue-600 hover:underline font-bold">
                    Construir
                  </Link>{" "}
                  na barra superior. No <strong>Brickla Studio</strong>, você pode inserir blocos, rampas, árvores, veículos, pontos de spawn e até programar interações em Lua! Confira também o{" "}
                  <a
                    href="https://ajuda.brickla.top"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline font-bold"
                  >
                    Help da API Lua
                  </a>{" "}
                  para documentação completa de scripts. Não se esqueça de clicar em <strong>Salvar</strong> no menu Arquivo antes de sair.
                </>
              ) : (
                <>
                  Want to create your own world or clothing? Click{" "}
                  <Link to="/create" className="text-blue-600 hover:underline font-bold">
                    Build
                  </Link>{" "}
                  in the top navigation bar. Inside <strong>Brickla Studio</strong>, you can place blocks, ramps, trees, vehicles, spawn points, and even script interactions in Lua! Check out the{" "}
                  <a
                    href="https://ajuda.brickla.top"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline font-bold"
                  >
                    Lua API Help
                  </a>{" "}
                  for complete scripting documentation. Don't forget to click <strong>Save</strong> in the File menu before leaving.
                </>
              )}
            </p>
          </section>

          <hr className="border-gray-300" />

          {/* Safety */}
          <section className="space-y-2">
            <h3 className="text-sm font-bold text-gray-800">
              {isPt ? "5. Dicas de Segurança" : "5. Safety Tips"}
            </h3>
            <ul className="list-disc pl-5 space-y-1">
              <li>
                {isPt
                  ? "Respeite todos os jogadores no chat e no fórum."
                  : "Be respectful to all players in chat and on the forum."}
              </li>
              <li>
                {isPt
                  ? "Se alguém estiver quebrando as regras dentro de um jogo, pressione ESC e clique em Reportar."
                  : "If someone is breaking the rules in a game, press ESC and click Report Abuse."}
              </li>
              <li className="font-bold text-red-600">
                {isPt
                  ? "Lembre-se: Nenhum administrador ou membro da Equipe Brickla jamais pedirá a sua senha!"
                  : "Remember: No administrator or Brickla Team member will ever ask for your password!"}
              </li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}



function Header({
  user,
  profile,
}: {
  user: User | null;
  profile: UserProfile | null;
}) {
  const navigate = useNavigate();
  const { language, t } = useLanguage();
  const hasModRights =
    !!profile?.isAdmin ||
    profile?.role === "co" ||
    profile?.role === "dev" ||
    profile?.role === "mod";

  const handleLogout = () => {
    signOut(auth);
    navigate("/");
  };

  const isOldEnough = () => {
    return isAccount13Plus(profile?.birthday);
  };


  return (
    <header className="bg-[#cc0000] text-white select-none">
      <div className="max-w-6xl mx-auto px-4 py-1 flex justify-between items-center h-12">
        <Link to="/" className="flex items-center">
          <img
            src={appConfig.assets.logoWithText}
            alt="Brickla"
            className="h-10 object-contain"
          />
        </Link>

        {user ? (
          <div className="flex items-center gap-4 text-xs font-bold">
            <div className="flex items-center gap-2">
              {hasModRights && (
                <img
                  src={appConfig.assets.logoIcon}
                  alt="Admin"
                  className="w-5 h-5 object-contain"
                />
              )}
              <span>{profile?.displayName || user.displayName}</span>
              <span
                className={`bg-black text-[9px] px-1 rounded-sm font-black`}
              >
                {isOldEnough() ? "+13" : "-13"}
              </span>
            </div>
            <div className="flex items-center gap-4">
              <div className="flex items-center gap-1 text-[#00ff00]">
                <span className="font-black italic">P$:</span>
                <span className="text-white font-black">
                  {formatParts(profile?.parts || 0)}
                </span>
              </div>
              <button
                onClick={() => navigate("/settings")}
                className="hover:opacity-80 transition-opacity"
              >
                <Settings size={18} />
              </button>
              {/* Admin Panel button removed so it can only be accessed via direct path /admin */}
              <button
                onClick={handleLogout}
                className="hover:opacity-80 transition-opacity"
              >
                <LogOut size={18} />
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-xs font-bold">
            <span className="text-[10px] text-white/90">
              <Link to="/signup" className="hover:underline">
                {t("auth.signup")}
              </Link>{" "}
              {language === "pt" ? "ou" : "or"}
            </span>
            <Link
              to="/login"
              className="bg-[#eeeeee] text-black px-4 py-0.5 border border-black shadow-[1px_1px_0_rgba(0,0,0,0.5)] font-bold hover:bg-white text-[11px]"
            >
              {t("auth.login")}
            </Link>
          </div>
        )}
      </div>

      {/* Primary Navigation */}
      <nav className="bg-[#990000] border-t border-black/10">
        <div className="max-w-4xl mx-auto flex justify-center text-[11px] font-bold py-1 gap-4">
          <Link to="/default" className="hover:underline">
            {t("nav.home")}
          </Link>
          <Link to="/games" className="hover:underline">
            {t("nav.games")}
          </Link>
          <Link to="/catalog" className="hover:underline">
            {t("nav.catalog")}
          </Link>
          <Link to="/people" className="hover:underline">
            {t("nav.people")}
          </Link>
          <Link to="/create" className="hover:underline">
            {t("nav.build")}
          </Link>
          <Link to="/contests" className="hover:underline">
            {t("nav.contests")}
          </Link>
          <Link to="/forum" className="hover:underline">
            {t("nav.forum")}
          </Link>
          <a
            href="https://blog.brickla.top"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            Blog
          </a>
          <Link to="/help" className="hover:underline">
            {t("nav.help")}
          </Link>
        </div>
      </nav>

      {/* Secondary Navigation (only when logged in) */}
      {user && (
        <nav className="bg-[#eeeeee] border-b border-gray-300 py-1 text-black">
          <div className="max-w-4xl mx-auto flex justify-center text-[10px] font-bold gap-4 lowercase">
            <Link to="/default" className="hover:underline">
              {t("subnav.home").toLowerCase()}
            </Link>
            <Link to={`/user/${user.uid}`} className="hover:underline">
              {t("subnav.profile").toLowerCase()}
            </Link>
            <Link to="/people" className="hover:underline">
              {t("subnav.friends").toLowerCase()}
            </Link>
            <Link to="/avatar" className="hover:underline">
              {t("subnav.avatar").toLowerCase()}
            </Link>
            <Link to="/search" className="hover:underline">
              {t("subnav.search").toLowerCase()}
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}

function UnderConstruction() {
  const { language } = useLanguage();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith("/m/");
  return (
    <div className="max-w-xl mx-auto py-20 text-center space-y-6">
      <div className="flex justify-center">
        <div className="w-24 h-24 bg-yellow-400 rounded-full flex items-center justify-center border-4 border-black animate-bounce">
          <Plus size={48} className="rotate-45" />
        </div>
      </div>
      <h1 className="text-4xl font-black italic uppercase tracking-tighter">
        {language === "pt" ? "Em Construção" : "Under Construction"}
      </h1>
      <p className="text-gray-500 font-bold">
        {language === "pt"
          ? "Esta página está atualmente sendo construída pela equipe do Brickla. Volte em breve!"
          : "This page is currently being built by the Brickla team. Check back soon!"}
      </p>
      <Link to={isMobileRoute ? "/m/games" : "/"} className="btn-classic inline-block px-8 py-2">
        {language === "pt" ? "Voltar ao Início" : "Back to Home"}
      </Link>
    </div>
  );
}

function ContestsPage() {
  return <UnderConstruction />;
}

function BlogPage() {
  useEffect(() => {
    window.location.href = "https://blog.brickla.top";
  }, []);
  return (
    <div className="flex items-center justify-center min-h-[60vh] text-center p-8">
      <div>
        <h2 className="text-xl font-bold mb-2">Redirecting to Blog...</h2>
        <p className="text-gray-600 mb-4">If you are not redirected automatically, click the link below.</p>
        <a href="https://blog.brickla.top" className="text-blue-600 underline font-semibold" target="_blank" rel="noopener noreferrer">
          Open blog.brickla.top
        </a>
      </div>
    </div>
  );
}

function MaintenanceScreen() {
  const [passwordValue, setPasswordValue] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const handleSecretLogin = async (inputVal: string) => {
    if (!inputVal) return;
    
    const separatorIndex = inputVal.indexOf(":");
    if (separatorIndex === -1) {
      return;
    }
    
    const email = inputVal.slice(0, separatorIndex).trim();
    const password = inputVal.slice(separatorIndex + 1).trim();
    
    try {
      setIsLoading(true);
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err: any) {
      console.error("Secret login failed:", err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    handleSecretLogin(passwordValue);
  };

  return (
    <div className="win7 min-h-screen bg-white text-black font-sans flex flex-col items-center justify-start pt-16 pb-12 px-4 select-none">
      <div className="w-full max-w-4xl flex flex-col items-center space-y-6">
        
        {/* Maintenance Banner */}
        <div className="w-full flex justify-center items-center">
          <img
            src={appConfig.assets.errorImage}
            alt="Brickla Maintenance"
            className="w-full h-auto object-contain max-h-[300px]"
            referrerPolicy="no-referrer"
          />
        </div>

        {/* Maintenance Announcement Text */}
        <div className="text-center w-full max-w-2xl px-4 mt-2">
          <h3 className="text-lg md:text-xl font-normal text-gray-800 tracking-tight font-sans">
            O site esta em manutenção, Volte em breve!
          </h3>
        </div>

        {/* Secret admin/dev login form styled with 7.css components */}
        <form onSubmit={handleSubmit} className="win7 flex flex-col items-center pt-8">
          <div className="flex items-center justify-center flex-wrap gap-1">
            <input
              type="password"
              value={passwordValue}
              onChange={(e) => setPasswordValue(e.target.value)}
              disabled={isLoading}
              className="w-44"
              style={{ height: '23px' }}
              placeholder=""
              autoComplete="current-password"
            />
            {["B", "R", "I", "C", "K", "L", "A"].map((letter, i) => (
              <button
                key={i}
                type="submit"
                disabled={isLoading}
                style={{ minWidth: '23px', height: '23px', padding: '0 5px', fontSize: '11px', fontWeight: 'bold' }}
              >
                {letter}
              </button>
            ))}
          </div>
        </form>

      </div>
    </div>
  );
}

function BannedScreen({ profile, activeWarning }: { profile: UserProfile | null; activeWarning?: any }) {
  const { language } = useLanguage();
  const isPt = language === "pt";
  const [agreed, setAgreed] = useState(false);

  if (!profile) return null;

  const isDeleted = profile.displayName === "[Conteudo deletado]" || profile.displayName === "[Content deleted]" || profile.bannedUntil === "permanent";

  // Calculate duration for temp bans
  let banDays = 1;
  let reActivationDateStr = "";
  if (profile.bannedUntil && profile.bannedUntil !== "permanent") {
    const bannedUntilDate = new Date(profile.bannedUntil);
    reActivationDateStr = bannedUntilDate.toLocaleString();
    const diffTime = bannedUntilDate.getTime() - Date.now();
    banDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    if (banDays < 1) banDays = 1;
  }

  const handleAcknowledge = async () => {
    if (!agreed || !activeWarning) return;
    try {
      const updatedWarnings = (profile.warnings || []).map((w: any) => {
        if (w.id === activeWarning.id) {
          return { ...w, acknowledged: true };
        }
        return w;
      });
      await updateDoc(doc(db, "users", profile.uid), {
        warnings: updatedWarnings,
      });
    } catch (err) {
      console.error("Failed to acknowledge warning:", err);
    }
  };

  const handleLogout = () => {
    signOut(auth);
  };

  // Select Title
  let title = "";
  if (activeWarning) {
    title = isPt ? "Aviso" : "Warning";
  } else if (isDeleted) {
    title = isPt ? "Conta Deletada" : "Account Deleted";
  } else {
    title = isPt ? `Banido por ${banDays} Dia(s)` : `Banned for ${banDays} Day${banDays > 1 ? "s" : ""}`;
  }

  // Select Moderator Note & Reason
  const modNote = activeWarning ? activeWarning.reason : (profile.banReason || (isPt ? "Decisão administrativa." : "Administrative decision."));
  const reviewedDate = activeWarning ? new Date(activeWarning.date).toLocaleString() : new Date().toLocaleString();

  return (
    <div className="w-full max-w-2xl bg-white border border-gray-400 p-8 shadow-md font-sans text-left text-gray-950">
      {/* Title */}
      <div className="border-b border-gray-300 pb-3 mb-5">
        <h1 className="text-2xl font-bold tracking-tight text-gray-900">{title}</h1>
      </div>

      {/* Main retro body */}
      <div className="space-y-4 text-xs leading-relaxed">
        <p>
          {isPt
            ? "Nossos monitores de conteúdo determinaram que seu comportamento no BRICKLA violou nossos Termos de Serviço. Nós terminaremos sua conta se você não seguir as regras."
            : "Our content monitors have determined that your behavior at BRICKLA has been in violation of our Terms of Service. We will terminate your account if you do not abide by the rules."}
        </p>

        {/* Reviewed details box */}
        <div className="border border-gray-400 bg-gray-50 p-4 font-sans space-y-3">
          <div>
            <span className="font-bold">{isPt ? "Revisado:" : "Reviewed:"}</span> {reviewedDate}
          </div>
          <div>
            <span className="font-bold">{isPt ? "Nota do Moderador:" : "Moderator Note:"}</span>{" "}
            <span className="font-mono bg-white border border-gray-200 px-2 py-1 block mt-1 whitespace-pre-wrap">
              {modNote}
            </span>
          </div>
        </div>

        <p>
          {isPt
            ? "Por favor, siga as Diretrizes da Comunidade do BRICKLA para que o BRICKLA continue sendo divertido para usuários de todas as idades."
            : "Please abide by the BRICKLA Community Guidelines so that BRICKLA can be fun for users of all ages."}
        </p>

        {/* Status/Agreement section */}
        <div className="border-t border-gray-300 pt-5 mt-5 space-y-4">
          {activeWarning ? (
            <div className="space-y-4">
              <p className="font-bold text-gray-800">
                {isPt
                  ? "Você pode reativar sua conta concordando com nossos Termos de Serviço."
                  : "You may re-activate your account by agreeing to our Terms of Service."}
              </p>
              <label className="flex items-center gap-3 cursor-pointer bg-gray-50 p-3 border border-gray-300 select-none">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                  className="w-4 h-4 cursor-pointer"
                />
                <span className="text-xs font-bold text-gray-800">
                  {isPt ? "Eu Concordo (I Agree)" : "I Agree"}
                </span>
              </label>
              <div className="flex gap-3">
                <button
                  onClick={handleAcknowledge}
                  disabled={!agreed}
                  className={`px-5 py-2 text-xs font-bold border border-gray-400 shadow-sm transition-all ${
                    agreed
                      ? "bg-gray-200 hover:bg-gray-300 text-black cursor-pointer"
                      : "bg-gray-100 text-gray-400 cursor-not-allowed"
                  }`}
                >
                  {isPt ? "Reativar Minha Conta" : "Reactivate My Account"}
                </button>
                <button
                  onClick={handleLogout}
                  className="px-5 py-2 text-xs font-bold bg-gray-100 hover:bg-gray-200 border border-gray-400 shadow-sm text-black cursor-pointer"
                >
                  {isPt ? "Sair" : "Logout"}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {isDeleted ? (
                <p className="font-bold text-red-600">
                  {isPt ? "Sua conta foi encerrada." : "Your account has been terminated."}
                </p>
              ) : (
                <p className="font-bold text-gray-800">
                  {isPt
                    ? `Sua conta foi desativada por ${banDays} dia(s). Você poderá reativá-la após ${reActivationDateStr}.`
                    : `Your account has been disabled for ${banDays} day${banDays > 1 ? "s" : ""}. You may re-activate it after ${reActivationDateStr}.`}
                </p>
              )}
              <div className="flex gap-3">
                <button
                  onClick={handleLogout}
                  className="px-5 py-2 text-xs font-bold bg-gray-100 hover:bg-gray-200 border border-gray-400 shadow-sm text-black cursor-pointer"
                >
                  {isPt ? "Sair" : "Logout"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function AppFooter() {
  const { language, t } = useLanguage();

  return (
    <footer className="bg-white py-8 px-4 mt-auto border-t border-gray-300">
      <div className="max-w-4xl mx-auto flex flex-col items-center">
        <div className="flex justify-center gap-4 text-[10px] text-blue-600 font-bold mb-4">
          <Link to="/privacy" className="hover:underline">
            {t("footer.privacy")}
          </Link>
          <span>|</span>
          <Link to="/tos" className="hover:underline">
            {language === "pt" ? "Termos de Serviço" : "Terms of Service"}
          </Link>
          <span>|</span>
          <Link to="/contact" className="hover:underline">
            {t("footer.contact")}
          </Link>
          <span>|</span>
          <Link to="/about" className="hover:underline">
            {t("footer.about")}
          </Link>
          <span>|</span>
          <a
            href="https://discord.gg/Sjm35MwCC"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            Discord
          </a>
        </div>

        <p className="text-[9px] text-gray-500 leading-relaxed text-center">
          {language === "pt" ? (
            <>
              Brickla, "Algo para criar!" foi feito pela Equipe Mtheu com o ❤︎︎
              <br />
              <br />O uso deste site significa sua aceitação dos Termos e
              Condições.
            </>
          ) : (
            <>
              Brickla, "Algo para criar!" foi feito pela Equipe Mtheu com o ❤︎︎
              <br />
              <br />
              Use of this site signifies your acceptance of the Terms and
              Conditions.
            </>
          )}
        </p>
        <p className="text-[9px] text-gray-400 font-mono mt-4">
          Brickla v1.4.2
        </p>
      </div>
    </footer>
  );
}

const playNativeGame = (game: Game) => {
  const gameId = game.sequentialId || game.id;
  window.location.href = `/games/${gameId}`;
};

function MyBricklaPage({
  user,
  profile,
}: {
  user: User | null;
  profile: UserProfile | null;
}) {
  const { language } = useLanguage();
  const [recentGames, setRecentGames] = useState<Game[]>([]);
  const [genericGames, setGenericGames] = useState<Game[]>([]);
  const [onlineCounts, setOnlineCounts] = useState<Record<string, number>>({});
  const [feeds, setFeeds] = useState<any[]>([]);
  const [feedInput, setFeedInput] = useState("");
  const [sharing, setSharing] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    const pollCounts = async () => {
      const counts = await fetchOnlinePlayerCounts();
      if (active) setOnlineCounts(counts);
    };
    pollCounts();
    const timer = setInterval(pollCounts, 6000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    const fetchRecent = async () => {
      const recentIds = JSON.parse(
        localStorage.getItem("brickla_recent") || "[]",
      );
      const games = [];
      for (const id of recentIds) {
        if (!id || id === "template") continue;
        try {
          const d = await getDoc(doc(db, "games", id));
          if (d.exists()) games.push({ id: d.id, ...d.data() } as Game);
        } catch (e) {
          console.error(e);
        }
      }
      setRecentGames(games);
    };
    fetchRecent();
  }, []);

  useEffect(() => {
    const q = query(collection(db, "games"), limit(5));
    return onSnapshot(
      q,
      (snap) => {
        setGenericGames(
          snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Game),
        );
      },
      (err) => {
        console.error("Error reading generic games:", err);
      },
    );
  }, []);

  useEffect(() => {
    const q = query(
      collection(db, "feeds"),
      orderBy("createdAt", "desc"),
      limit(15),
    );
    return onSnapshot(
      q,
      (snap) => {
        const loaded = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setFeeds(loaded);
      },
      (err) => {
        console.error("Error reading feeds:", err);
      },
    );
  }, []);

  const handleShareStatus = async (e: FormEvent) => {
    e.preventDefault();
    if (!feedInput.trim() || !user || !profile) return;
    setSharing(true);
    try {
      const cleanMessage = filterBadWords(feedInput.trim());
      await addDoc(collection(db, "feeds"), {
        uid: user.uid,
        displayName: profile.displayName || user.displayName || "Guest",
        message: cleanMessage,
        createdAt: new Date().toISOString(),
      });
      setFeedInput("");
    } catch (err: any) {
      console.error("Failed to share feed update:", err);
      alert("Failed to share status: " + err.message);
    } finally {
      setSharing(false);
    }
  };

  const handleDeleteFeed = async (id: string) => {
    if (
      await (window as any).customConfirm(
        "Are you sure you want to delete this update?",
      )
    ) {
      try {
        await deleteDoc(doc(db, "feeds", id));
      } catch (err: any) {
        alert("Failed to delete status: " + err.message);
      }
    }
  };

  if (!user || !profile) return null;

  const formatFeedDate = (isoStr: string) => {
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return "1/1/1970 at 12:00 AM";
      const datePart = `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
      let hours = d.getHours();
      const minutes = d.getMinutes().toString().padStart(2, "0");
      const ampm = hours >= 12 ? "PM" : "AM";
      hours = hours % 12;
      hours = hours ? hours : 12;
      return `${datePart} at ${hours}:${minutes} ${ampm}`;
    } catch (e) {
      return "1/1/1970 at 12:00 AM";
    }
  };

  const activeRecentlyPlayed =
    recentGames.length > 0
      ? recentGames
      : genericGames.length > 0
        ? genericGames
        : [];


  return (
    <div className="space-y-6 select-none min-h-[450px]">
      {/* Title greeting */}
      <div className="border-b border-gray-200 pb-2">
        <h1 className="text-3xl font-extrabold text-gray-950 tracking-tight font-sans">
          {language === "pt"
            ? `Olá, ${profile.displayName}!`
            : `Hello, ${profile.displayName}!`}
        </h1>
      </div>

      <div className="grid grid-cols-12 gap-6 items-start">
        {/* LEFT COLUMN: Character Profile */}
        <div className="col-span-12 md:col-span-3 space-y-6">
          {/* Character showcase (plain, no cards/blue-headers/borders/backgrounds) */}
          <div className="flex flex-col items-center justify-center p-1">
            <div className="w-full aspect-[4/5] flex items-center justify-center p-1 mb-2 relative overflow-hidden">
              <AvatarDisplay avatar={profile.avatar} size="full" />
            </div>
            <div className="w-full text-left space-y-1 mt-1">
              <h2 className="text-sm font-bold text-gray-900 capitalize">
                {profile.displayName}
              </h2>
              <p className="text-[10px] text-gray-500 font-bold">
                {language === "pt"
                  ? `Membro desde ${new Date(profile.createdAt).toLocaleDateString()}`
                  : `Member since ${new Date(profile.createdAt).toLocaleDateString()}`}
              </p>
              <Link
                to="/avatar"
                className="btn-classic w-full text-center mt-2 bg-blue-50 text-blue-700 py-1 uppercase tracking-wider text-[9px] font-black hover:bg-blue-100 block border-blue-200"
              >
                {language === "pt" ? "Editar Aparência" : "Edit Appearance"}
              </Link>
            </div>
          </div>
        </div>

        {/* MIDDLE COLUMN: What are you up to & Social Feed */}
        <div className="col-span-12 md:col-span-6 space-y-6">
          {/* Status update box - "What are you up to?" */}
          <div className="bg-white border text-inherit">
            <form
              onSubmit={handleShareStatus}
              className="flex gap-2 items-center"
            >
              <input
                type="text"
                placeholder={
                  language === "pt"
                    ? "O que você está fazendo?"
                    : "What are you up to?"
                }
                value={feedInput}
                onChange={(e) => setFeedInput(e.target.value)}
                maxLength={280}
                className="flex-1 border border-gray-300 rounded px-3 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400 font-sans"
                disabled={sharing}
              />
              <button
                type="submit"
                disabled={sharing || !feedInput.trim()}
                className="px-4 py-1.5 bg-[#fcfcfc] border border-gray-300 text-[11px] font-bold rounded hover:bg-[#f1f1f1] active:bg-[#e2e2e2] disabled:opacity-50 shadow-sm"
              >
                {language === "pt" ? "Compartilhar" : "Share"}
              </button>
            </form>
          </div>

          {/* Social feed - "My Feed" */}
          <div className="space-y-3">
            <div className="text-xl font-bold text-gray-950 font-sans pb-2 border-b border-gray-200">
              {language === "pt" ? "Meu Feed" : "My Feed"}
            </div>
            <div className="space-y-1 divide-y divide-gray-150">
              {feeds.length === 0 ? (
                <div className="py-6 text-center text-xs text-gray-500 font-medium italic border border-dashed border-gray-200 bg-gray-50/60 rounded">
                  {language === "pt"
                    ? "Nenhuma atualização no feed ainda. Compartilhe o primeiro status acima!"
                    : "No status updates yet. Be the first to share an update above!"}
                </div>
              ) : (
                feeds.map((feedItem: any, index: number) => (
                  <div
                    key={feedItem.id || index}
                    className="flex gap-3 pt-3 first:pt-0 items-start justify-between"
                  >
                    <div className="flex gap-3 items-start overflow-hidden flex-1">
                      {/* Small user avatar thumbnail fetched directly by author UID */}
                      <div className="w-10 h-10 border border-gray-350 bg-gray-50 flex-shrink-0 relative overflow-hidden rounded">
                        <AvatarDisplay
                          userId={feedItem.uid}
                          avatar={feedItem.avatar}
                          size="sm"
                        />
                      </div>
                      {/* Social contents */}
                      <div className="text-xs space-y-0.5 overflow-hidden">
                        <Link
                          to={`/user/${feedItem.uid || "system"}`}
                          className="font-extrabold text-blue-600 hover:underline block leading-none"
                        >
                          <CreatorName userId={feedItem.uid || "system"} fallback={feedItem.displayName} />
                        </Link>
                        <p className="text-[#111] font-medium leading-relaxed break-words whitespace-pre-wrap italic">
                          "{filterBadWords(feedItem.message || "")}"
                        </p>
                        <span className="text-[9px] text-gray-400 font-bold block pb-1">
                          {formatFeedDate(feedItem.createdAt)}
                        </span>
                      </div>
                    </div>

                    {/* Owner Delete */}
                    <div className="flex items-center gap-1.5 self-center flex-shrink-0">
                      {feedItem.uid === user.uid && (
                        <button
                          onClick={() => handleDeleteFeed(feedItem.id)}
                          className="text-red-500 hover:text-red-700 text-[9px] bg-red-50 border border-red-200 px-1.5 py-0.5 rounded hover:bg-red-100 transition-colors font-bold"
                          title={
                            language === "pt" ? "Excluir Status" : "Delete Update"
                          }
                        >
                          {language === "pt" ? "Excluir" : "Delete"}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Recently Played Games */}
        <div className="col-span-12 md:col-span-3 space-y-4">
          <div className="space-y-2">
            <div className="text-[12px] font-black uppercase tracking-wider text-gray-600 border-b border-gray-205 pb-1">
              {language === "pt"
                ? "Jogos Jogados Recentemente"
                : "Recently Played Games"}
            </div>
            <div className="space-y-3 pt-1">
              {activeRecentlyPlayed.length === 0 ? (
                <div className="py-4 text-center text-xs text-gray-400 italic">
                  {language === "pt"
                    ? "Nenhum jogo recente ainda."
                    : "No recent games yet."}
                </div>
              ) : (
                activeRecentlyPlayed.map((game: any, index: number) => (
                  <div
                    key={game.id || index}
                    onClick={() =>
                      game.id &&
                      navigate(`/games/${game.sequentialId || game.id}`)
                    }
                    className="flex items-center gap-2.5 p-1 hover:bg-blue-50/55 cursor-pointer rounded transition-colors group"
                  >
                    {/* Rectangular game thumbnail */}
                    <div className="w-16 h-10 bg-gray-50 border border-gray-350 flex-shrink-0 overflow-hidden relative rounded-sm">
                      <img
                        src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)}
                        alt={game.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                    <div className="overflow-hidden min-w-0">
                      <h4 className="font-extrabold text-[11px] text-blue-600 group-hover:underline truncate leading-snug">
                        {game.title}
                      </h4>
                      {(() => {
                        const count = onlineCounts[game.id] || (game.sequentialId ? onlineCounts[String(game.sequentialId)] : 0) || 0;
                        if (count <= 0) return null;
                        return (
                          <p className="text-[9px] font-bold text-red-600 leading-tight mt-0.5">
                            {`${count} ${
                              language === "pt"
                                ? count === 1 ? "pessoa online" : "pessoas online"
                                : count === 1 ? "person online" : "people online"
                            }`}
                          </p>
                        );
                      })()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
function HomePage({
  user,
  profile,
}: {
  user: User | null;
  profile: UserProfile | null;
}) {
  const [featuredGame, setFeaturedGame] = useState<Game | null>(null);
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const { language } = useLanguage();
  const navigate = useNavigate();

  useEffect(() => {
    let isCancelled = false;

    const extractIdFromDoc = (data: any, allowAnyField: boolean) => {
      if (!data) return null;
      const explicit =
        data.featuredGameId ??
        data.gameId ??
        data.sequentialId ??
        data.featuredGame ??
        data.id ??
        data.destaque;
      if (explicit !== undefined && explicit !== null && String(explicit).trim() !== "") {
        return explicit;
      }
      if (allowAnyField) {
        const found = Object.values(data).find(
          (v) =>
            typeof v === "number" ||
            (typeof v === "string" && v.trim() !== ""),
        );
        if (found !== undefined) return found;
      }
      return null;
    };

    const fallbackToFirstGame = async () => {
      try {
        const q = query(collection(db, "games"), limit(1));
        const snap = await getDocs(q);
        if (!isCancelled && !snap.empty) {
          setFeaturedGame({
            id: snap.docs[0].id,
            ...snap.docs[0].data(),
          } as Game);
        }
      } catch (err) {
        console.error("Error loading fallback featured game:", err);
      }
    };

    const loadFeatured = async () => {
      try {
        const [sysSnap, setCfgSnap, setGlobSnap] = await Promise.all([
          getDoc(doc(db, "system", "config")).catch(() => null),
          getDoc(doc(db, "settings", "config")).catch(() => null),
          getDoc(doc(db, "settings", "global")).catch(() => null),
        ]);
        if (isCancelled) return;

        const rawId =
          extractIdFromDoc(sysSnap?.exists() ? sysSnap.data() : null, true) ??
          extractIdFromDoc(setCfgSnap?.exists() ? setCfgSnap.data() : null, true) ??
          extractIdFromDoc(setGlobSnap?.exists() ? setGlobSnap.data() : null, false);

        if (rawId === undefined || rawId === null || String(rawId).trim() === "") {
          await fallbackToFirstGame();
          return;
        }

        const strId = String(rawId).trim();
        const numId = Number(strId);
        let foundGame: Game | null = null;

        if (!isNaN(numId)) {
          const qNum = query(
            collection(db, "games"),
            where("sequentialId", "==", numId),
            limit(1),
          );
          const snapNum = await getDocs(qNum);
          if (!snapNum.empty) {
            foundGame = { id: snapNum.docs[0].id, ...snapNum.docs[0].data() } as Game;
          }
        }

        if (!foundGame) {
          const qStr = query(
            collection(db, "games"),
            where("sequentialId", "==", strId),
            limit(1),
          );
          const snapStr = await getDocs(qStr);
          if (!snapStr.empty) {
            foundGame = { id: snapStr.docs[0].id, ...snapStr.docs[0].data() } as Game;
          }
        }

        if (!foundGame) {
          const directSnap = await getDoc(doc(db, "games", strId));
          if (directSnap.exists()) {
            foundGame = { id: directSnap.id, ...directSnap.data() } as Game;
          }
        }

        if (isCancelled) return;

        if (foundGame) {
          setFeaturedGame(foundGame);
        } else {
          await fallbackToFirstGame();
        }
      } catch (err) {
        console.error("Error resolving featured game:", err);
        if (!isCancelled) {
          await fallbackToFirstGame();
        }
      }
    };

    loadFeatured();

    return () => {
      isCancelled = true;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await signInWithIdentifierAndPassword(loginEmail, loginPassword);
      navigate("/default");
    } catch (err: any) {
      if (err?.code === "auth/username-not-linked") {
        alert(
          language === "pt"
            ? "Para habilitar login com o Username, Logue uma vez!"
            : "To enable login with Username, log in once!"
        );
      } else {
        alert(
          language === "pt"
            ? "Falha no login. Verifique seu nome de usuário (ou e-mail) e senha."
            : "Login failed. Please check your username (or email) and password."
        );
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-12 gap-2 items-stretch min-h-[250px]">
        {/* Member Login Section */}
        <div className="col-span-3">
          <div className="bg-[#e9e9e9] border-2 border-white shadow-[2px_2px_0_rgba(0,0,0,0.1)] p-4 h-full">
            <h3 className="text-[11px] font-bold uppercase mb-4 tracking-tighter text-gray-800 border-b border-gray-300 pb-1">
              {language === "pt" ? "Login de Membro" : "Member Login"}
            </h3>
            {user ? (
              <div className="flex flex-col items-center py-2 space-y-3">
                <div className="text-center">
                  <p className="text-[11px] font-bold text-gray-800">
                    {language === "pt"
                      ? "Bem-vindo(a) de volta,"
                      : "Welcome back,"}
                  </p>
                  <p className="text-[14px] font-black italic text-[#3b5998] tracking-tighter uppercase">
                    {profile?.displayName || user.displayName}
                  </p>
                </div>
                <Link
                  to="/default"
                  className="btn-classic block w-full text-center py-1.5 text-[11px]"
                >
                  {language === "pt"
                    ? "Ir para Meu Brickla"
                    : "Go to My Brickla"}
                </Link>
              </div>
            ) : (
              <form onSubmit={handleLogin} className="space-y-3">
                <div className="flex items-center gap-1">
                  <label className="text-[10px] font-bold w-12 text-right">
                    {language === "pt" ? "Usuário:" : "User:"}
                  </label>
                  <input
                    type="text"
                    placeholder={language === "pt" ? "Nick ou Email" : "Username or Email"}
                    className="flex-1 bg-white border border-gray-400 px-1 py-0.5 text-xs outline-none"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <label className="text-[10px] font-bold w-12 text-right">
                    {language === "pt" ? "Senha:" : "Password:"}
                  </label>
                  <input
                    type="password"
                    className="flex-1 bg-white border border-gray-400 px-1 py-0.5 text-xs outline-none"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-2 pt-2 items-center">
                  <button
                    type="submit"
                    className="bg-[#eeeeee] border border-gray-400 px-6 py-0.5 text-[11px] font-bold hover:bg-white transition-colors"
                  >
                    {language === "pt" ? "Entrar" : "Sign In"}
                  </button>
                  <div className="text-[9px] text-gray-600">
                    {language === "pt" ? "Não é Membro?" : "Not a Member?"}
                  </div>
                  <Link
                    to="/signup"
                    className="bg-[#3b5998] text-white border border-black px-8 py-0.5 text-[11px] font-bold text-center hover:brightness-110 shadow-sm"
                  >
                    {language === "pt" ? "Cadastre-se" : "Sign Up"}
                  </Link>
                </div>
              </form>
            )}
          </div>
        </div>

        {/* Community Hero Video Showcase */}
        <div className="col-span-6 px-2 flex flex-col">
          <div className="bg-black border-2 border-[#b0b0b0] rounded shadow-[2px_2px_0_rgba(0,0,0,0.15)] flex flex-col h-full overflow-hidden min-h-[220px]">
            <div className="relative w-full flex-1 aspect-video min-h-[190px] bg-black">
              <iframe
                className="w-full h-full border-0 absolute inset-0"
                src="https://www.youtube-nocookie.com/embed/n3kL1t3g4i4?rel=0&modestbranding=1"
                title="Brickla Showcase"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
              />
            </div>
            <div className="bg-[#e9e9e9] border-t border-gray-300 px-3 py-1.5 flex items-center justify-between text-[11px] font-bold text-gray-800">
              <span className="truncate">
                {language === "pt" ? "O que é o Brickla? Veja o vídeo" : "What is Brickla? Watch video"}
              </span>
              <button
                onClick={() => navigate("/games")}
                className="text-[#3b5998] hover:text-blue-700 hover:underline uppercase text-[10px] whitespace-nowrap ml-2 cursor-pointer font-black"
              >
                {language === "pt" ? "Explorar Jogos »" : "Explore Games »"}
              </button>
            </div>
          </div>
        </div>

        {/* Play Now Circular Button Area */}
        <div className="col-span-3 flex items-center justify-center">
          <button
            onClick={() => navigate("/games")}
            className="group active:scale-95 transition-transform border-0 bg-transparent cursor-pointer outline-none"
          >
            <img
              src="https://res.cloudinary.com/dpa0gyvup/image/upload/v1782410852/ssss_piiile.png"
              alt={language === "pt" ? "Jogar Agora" : "Play Now"}
              className="w-40 h-40 object-contain hover:brightness-110 transition-all drop-shadow-lg"
            />
          </button>
        </div>
      </div>

      <div className="border-t-4 border-gray-300 pt-1" />

      <div className="grid grid-cols-12 gap-6 pt-4">
        {/* Recommended Area */}
        <div className="col-span-12">
          <div className="bg-white border border-gray-300 p-6">
            <h2 className="text-4xl font-bold text-gray-800 mb-1">
              {language === "pt"
                ? "Jogo Grátis em Destaque"
                : "Featured Free Game"}
            </h2>
            {featuredGame ? (
              <div className="space-y-4">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-lg font-black uppercase tracking-tight">
                    {featuredGame.title}
                  </h3>
                  <span className="text-xs">
                    {language === "pt" ? "por" : "by"}{" "}
                    <Link
                      to={`/user/${featuredGame.creatorId}`}
                      className="text-blue-600 hover:underline"
                    >
                      {featuredGame.creator}
                    </Link>
                  </span>
                </div>
                <div className="flex gap-6">
                  <div
                    className="flex-1 aspect-video bg-gray-100 border border-gray-200 overflow-hidden relative group cursor-pointer"
                    onClick={() =>
                      navigate(
                        `/games/${featuredGame.sequentialId || featuredGame.id}`,
                      )
                    }
                  >
                    <img
                      src={getGameThumbnail(featuredGame.thumbnail, featuredGame.sequentialId || featuredGame.id)}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-700"
                      alt={featuredGame.title}
                    />
                  </div>
                  <div className="w-64 space-y-4">
                    <button
                      onClick={() => playNativeGame(featuredGame)}
                      className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 rounded shadow-[inset_0_1px_0_rgba(255,255,255,0.3)] border-b-4 border-blue-800 active:border-b-0 active:translate-y-[2px] transition-all text-xl"
                    >
                      {language === "pt" ? "Jogar" : "Play This"}
                    </button>
                    <div className="space-y-3 text-xs border-t border-gray-100 pt-4">
                      <div className="flex flex-col">
                        <span className="text-gray-400 font-bold uppercase text-[9px]">
                          {language === "pt" ? "Atualizado:" : "Updated:"}
                        </span>
                        <span className="font-bold">
                          {new Date(
                            featuredGame.createdAt,
                          ).toLocaleDateString()}
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-gray-400 font-bold uppercase text-[9px]">
                          {language === "pt" ? "Visitado:" : "Visited:"}
                        </span>
                        <span className="font-bold">
                          {(featuredGame.visits || 0).toLocaleString()}{" "}
                          {language === "pt" ? "vezes" : "times"}
                        </span>
                      </div>
                      <div className="flex flex-col">
                        <span className="text-gray-400 font-bold uppercase text-[9px]">
                          {language === "pt" ? "Favoritado:" : "Favorited:"}
                        </span>
                        <span className="font-bold">
                          0 {language === "pt" ? "vezes" : "times"}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-64 flex items-center justify-center border-2 border-dashed border-gray-200 rounded text-gray-400 italic">
                {language === "pt"
                  ? "Carregando conteúdo em destaque..."
                  : "Loading featured content..."}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function AuthPage({ type }: { type: "login" | "signup" }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const [birthDay, setBirthDay] = useState("");
  const [birthMonth, setBirthMonth] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [gender, setGender] = useState<"male" | "female" | "other" | "">("");
  const [error, setError] = useState("");
  const [isSubmittingAuth, setIsSubmittingAuth] = useState(false);
  const [signupCooldownSec, setSignupCooldownSec] = useState(0);
  const authLockRef = useRef(false);
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith("/m/");
  const routePrefix = isMobileRoute ? "/m" : "";

  const { language } = useLanguage();

  useEffect(() => {
    if (type !== "signup") return;
    const updateSignupTimer = () => {
      const lastSignup = Number(localStorage.getItem("brickla_last_signup_ts") || 0);
      const diff = Date.now() - lastSignup;
      if (diff < 60000) {
        setSignupCooldownSec(Math.ceil((60000 - diff) / 1000));
      } else {
        setSignupCooldownSec(0);
      }
    };
    updateSignupTimer();
    const timer = setInterval(updateSignupTimer, 500);
    return () => clearInterval(timer);
  }, [type]);

  const handleAuth = async (e: FormEvent) => {
    e.preventDefault();

    // Instantaneous synchronous lock: block multiple clicks in the exact same millisecond/second
    if (authLockRef.current || isSubmittingAuth) {
      return;
    }

    if (type === "signup") {
      const lastSignupTs = Number(localStorage.getItem("brickla_last_signup_ts") || 0);
      const now = Date.now();
      if (lastSignupTs && now - lastSignupTs < 60000) {
        const waitSec = Math.ceil((60000 - (now - lastSignupTs)) / 1000);
        setError(
          language === "pt"
            ? `Aguarde ${waitSec}s antes de criar outra conta (cooldown de 1 minuto).`
            : `Please wait ${waitSec}s before creating another account (1-minute cooldown).`
        );
        return;
      }

      if (password !== confirmPassword) {
        setError(
          language === "pt" ? "Senhas não coincidem" : "Passwords do not match",
        );
        return;
      }
      if (!birthDay || !birthMonth || !birthYear) {
        setError(
          language === "pt"
            ? "Por favor, informe sua data de nascimento completa"
            : "Please provide your full birthday",
        );
        return;
      }
      if (!gender) {
        setError(
          language === "pt"
            ? "Por favor, selecione um gênero"
            : "Please select a gender",
        );
        return;
      }
      if (name.includes(" ")) {
        setError(
          language === "pt"
            ? "Seu nick não pode conter espaços"
            : "Username cannot contain spaces",
        );
        return;
      }
      if (name.length < 3 || name.length > 20) {
        setError(
          language === "pt"
            ? "Seu nick deve ter 3-20 caracteres"
            : "Username must be 3-20 characters",
        );
        return;
      }

      if (!isTextAppropriateSync(name)) {
        setError(
          language === "pt"
            ? "Este nome de usuário contém palavras ou contatos não permitidos"
            : "Username contains disallowed words or sensitive information",
        );
        return;
      }

    authLockRef.current = true;
    setIsSubmittingAuth(true);
  }

  setError("");

  try {
    if (type === "signup") {
      const usersRef = collection(db, "users");
      const trimmedName = name.trim();
      const lowerDesired = trimmedName.toLowerCase();
      const [lowerSnap, exactSnap] = await Promise.all([
        getDocs(query(usersRef, where("displayNameLower", "==", lowerDesired), limit(1))),
        getDocs(query(usersRef, where("displayName", "==", trimmedName), limit(1))),
      ]);
      const nameTaken = !lowerSnap.empty || !exactSnap.empty;
      if (nameTaken) {
        setError(
          language === "pt"
            ? "Este nick já está em uso"
            : "Username is already taken",
        );
        setIsSubmittingAuth(false);
        authLockRef.current = false;
        return;
      }

      const clickInstant = Date.now();
      localStorage.setItem("brickla_last_signup_ts", String(clickInstant));
      setSignupCooldownSec(60);

      const birthday = `${birthYear.toString().padStart(4, "0")}-${birthMonth.toString().padStart(2, "0")}-${birthDay.toString().padStart(2, "0")}`;
      const isSignupUnder13 = isAccountUnder13(birthday);

      // If the account is under 13 (-13), never allow adding or using an email under any circumstances
      const cleanEmail = isSignupUnder13 ? "" : email.trim();
      const authEmail = cleanEmail ? cleanEmail : buildNoEmailAddress(name);
      const userCredential = await createUserWithEmailAndPassword(
        auth,
        authEmail,
        password,
      );
      await updateProfile(userCredential.user, { displayName: name });

      const nextUserId = await getNextId("users");

      const publicProfile: UserProfile = {
        uid: userCredential.user.uid,
        sequentialId: nextUserId,
        displayName: name,
        displayNameLower: name.trim().toLowerCase(),
        avatar: DEFAULT_AVATAR,
        createdAt: new Date().toISOString(),
        isAdmin: false,
        parts: 0,
        friends: [],
        friendRequests: [],
        inventory: [],
      };

      await setDoc(doc(db, "users", userCredential.user.uid), publicProfile);
        await setDoc(
          doc(db, "users", userCredential.user.uid, "private", "info"),
          {
            birthday,
            gender,
            ...(!isSignupUnder13 && cleanEmail ? { email: cleanEmail } : {}),
          },
          { merge: true }
        );
        await syncEncryptedUsernameAuth(
          userCredential.user.uid,
          authEmail,
          password
        );
        navigate(`${routePrefix}/bonus-round`);
      } else {
        await signInWithIdentifierAndPassword(email, password);
        navigate(isMobileRoute ? "/m/home" : "/default");
      }
    } catch (err: any) {
      if (err?.code === "auth/username-not-linked") {
        setError(
          language === "pt"
            ? "Para habilitar login com o Username, Logue uma vez!"
            : "To enable login with Username, log in once!"
        );
      } else if (
        err?.code === "auth/user-not-found" ||
        err?.code === "auth/invalid-credential" ||
        err?.code === "auth/wrong-password"
      ) {
        setError(
          language === "pt"
            ? "Nome de usuário/e-mail ou senha incorretos."
            : "Incorrect username/email or password."
        );
      } else {
        setError(err.message);
      }
    } finally {
      authLockRef.current = false;
      setIsSubmittingAuth(false);
    }
  };

  if (type === "login") {
    return (
      <div className="flex items-center justify-center p-8 py-20">
        <div className="border border-black flex w-full max-w-2xl bg-white shadow-[2px_2px_0_rgba(0,0,0,0.1)]">
          <div className="flex-1 p-8 border-r border-gray-300">
            <h2 className="text-xl font-bold mb-6 italic uppercase tracking-tighter">
              {language === "pt" ? "Entrar" : "Log In"}
            </h2>
            <form onSubmit={handleAuth} className="space-y-4">
              <div className="flex items-center gap-2">
                <label className="w-24 text-right text-[10px] font-bold">
                  {language === "pt" ? "Usuário:" : "Username:"}
                </label>
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  type="text"
                  placeholder={language === "pt" ? "Seu nick ou e-mail" : "Username or email"}
                  className="border border-gray-400 px-1 py-0.5 text-xs flex-1 outline-none focus:border-blue-500"
                  required
                />
              </div>
              <div className="flex items-center gap-2">
                <label className="w-24 text-right text-[10px] font-bold">
                  {language === "pt" ? "Senha:" : "Password:"}
                </label>
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  className="border border-gray-400 px-1 py-0.5 text-xs flex-1 outline-none focus:border-blue-500"
                  required
                />
              </div>
              {error && (
                <p className="text-red-500 text-[10px] text-center">{error}</p>
              )}
              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  className="bg-[#eeeeee] border border-gray-400 px-6 py-0.5 text-[11px] font-bold hover:bg-white active:translate-y-[1px]"
                >
                  {language === "pt" ? "Entrar" : "Log In"}
                </button>
              </div>
              <div className="pt-4 flex justify-between items-center text-[10px]">
                <button
                  type="button"
                  onClick={async () => {
                    const promptFn = (window as any).customPrompt || window.prompt;
                    const initialEmail = email.trim().includes("@") ? email.trim() : "";
                    const targetInput = initialEmail || (await promptFn(
                      language === "pt"
                        ? "Digite o endereço de e-mail da sua conta para receber o link de redefinição de senha:"
                        : "Enter your account email address to receive a password reset link:"
                    ));
                    if (!targetInput || !targetInput.trim()) return;
                    if (!targetInput.trim().includes("@")) {
                      alert(
                        language === "pt"
                          ? "Por segurança (os e-mails são criptografados com sua senha), informe seu endereço de e-mail completo para redefinir a senha."
                          : "For security (emails are encrypted with your password), please enter your full email address to reset your password."
                      );
                      return;
                    }
                    try {
                      auth.languageCode = language === "pt" ? "pt" : "en";
                      await sendPasswordResetEmail(auth, targetInput.trim());
                      alert(
                        language === "pt"
                          ? "E-mail de redefinição de senha enviado! Verifique sua caixa de entrada e também a pasta de Spam/Lixo Eletrônico."
                          : "Password reset email sent! Please check your inbox and Spam/Junk folder."
                      );
                    } catch (err: any) {
                      alert(
                        (language === "pt"
                          ? "Erro ao enviar e-mail de redefinição: "
                          : "Failed to send password reset email: ") + (err.message || err)
                      );
                    }
                  }}
                  className="text-blue-600 hover:underline cursor-pointer"
                >
                  {language === "pt"
                    ? "Esqueceu sua senha?"
                    : "Forgot your password?"}
                </button>
                <Link
                  to={`${routePrefix}/signup`}
                  className="text-blue-600 hover:underline font-bold"
                >
                  {language === "pt"
                    ? "Não é membro? Cadastre-se!"
                    : "Not a member? Sign Up!"}
                </Link>
              </div>
            </form>
          </div>
          <div className="w-64 bg-gray-100 p-8 flex flex-col justify-center">
            <h2 className="text-lg font-bold mb-4 uppercase tracking-tighter italic">
              {language === "pt" ? "Novo Usuário?" : "New User?"}
            </h2>
            <p className="text-[10px] mb-4 text-gray-600">
              {language === "pt"
                ? "Você precisa de uma conta para jogar Brickla."
                : "You need an account to play Brickla."}
            </p>
            <p className="text-[10px] mb-6 text-gray-600 italic">
              {language === "pt"
                ? "Criar uma conta é grátis e leva apenas um minuto. Junte-se à comunidade hoje!"
                : "Creating an account is free and only takes a minute. Join the community today!"}
            </p>
            <Link
              to={`${routePrefix}/signup`}
              className="btn-classic text-center py-1.5 text-[11px] block"
            >
              {language === "pt" ? "Registrar Agora" : "Register Now"}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto pt-10 px-8 pb-20">
      <h1
        className="text-[32px] text-center font-bold mb-10"
        style={{ fontFamily: '"Comic Sans MS", "Comic Sans", cursive' }}
      >
        {language === "pt"
          ? "Crie sua conta para criar!"
          : "Create your account to create!"}
      </h1>

      <div className="flex">
        <div className="flex-[0.65] pr-10">
          <form onSubmit={handleAuth} className="space-y-5">
            {/* Aniversario */}
            <div className="flex gap-4">
              <div className="w-28 text-right font-bold text-sm pt-1">
                {language === "pt" ? "Aniversario" : "Birthday"}
              </div>
              <div className="flex-1">
                <div className="flex gap-1.5">
                  <select
                    value={birthMonth}
                    onChange={(e) => setBirthMonth(e.target.value)}
                    className="border border-gray-400 text-xs p-0.5 outline-none bg-white rounded-none w-[60px]"
                    required
                  >
                    <option value="">
                      {language === "pt" ? "Mês" : "Month"}
                    </option>
                    {[
                      "Jan",
                      "Feb",
                      "Mar",
                      "Apr",
                      "May",
                      "Jun",
                      "Jul",
                      "Aug",
                      "Sep",
                      "Oct",
                      "Nov",
                      "Dec",
                    ].map((m, i) => (
                      <option key={m} value={i + 1}>
                        {language === "pt"
                          ? [
                              "Jan",
                              "Fev",
                              "Mar",
                              "Abr",
                              "Mai",
                              "Jun",
                              "Jul",
                              "Ago",
                              "Set",
                              "Out",
                              "Nov",
                              "Dez",
                            ][i]
                          : m}
                      </option>
                    ))}
                  </select>
                  <select
                    value={birthDay}
                    onChange={(e) => setBirthDay(e.target.value)}
                    className="border border-gray-400 text-xs p-0.5 outline-none bg-white rounded-none w-[50px]"
                    required
                  >
                    <option value="">
                      {language === "pt" ? "Dia" : "Day"}
                    </option>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                  <select
                    value={birthYear}
                    onChange={(e) => setBirthYear(e.target.value)}
                    className="border border-gray-400 text-xs p-0.5 outline-none bg-white rounded-none w-[60px]"
                    required
                  >
                    <option value="">
                      {language === "pt" ? "Ano" : "Year"}
                    </option>
                    {Array.from(
                      { length: 100 },
                      (_, i) => new Date().getFullYear() - i,
                    ).map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </div>
                <p className="text-[10px] text-gray-500 mt-1 leading-snug">
                  {language === "pt"
                    ? "Insira sua data de nascimento para uma experiência personalizada."
                    : "Enter your birth date for a personalized experience."}
                  <br />
                  {language === "pt"
                    ? "Ela não será compartilhada com terceiros."
                    : "It will not be shared with third parties."}
                </p>
              </div>
            </div>

            {/* Genero */}
            <div className="flex gap-4">
              <div className="w-28 text-right font-bold text-sm pt-0.5">
                {language === "pt" ? "Genero:" : "Gender:"}
              </div>
              <div className="flex items-center gap-2 text-xs">
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="gender"
                    value="male"
                    checked={gender === "male"}
                    onChange={() => setGender("male")}
                    className="accent-blue-600"
                  />{" "}
                  {language === "pt" ? "Homem" : "Male"}
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="gender"
                    value="female"
                    checked={gender === "female"}
                    onChange={() => setGender("female")}
                    className="accent-pink-600"
                  />{" "}
                  {language === "pt" ? "Mulher" : "Female"}
                </label>
                <label className="flex items-center gap-1">
                  <input
                    type="radio"
                    name="gender"
                    value="other"
                    checked={gender === "other"}
                    onChange={() => setGender("other")}
                    className="accent-purple-600"
                  />{" "}
                  {language === "pt" ? "Outro" : "Other"}
                </label>
              </div>
            </div>

            {/* Seu nick */}
            <div className="flex gap-4">
              <div className="w-28 text-right font-bold text-sm pt-1">
                {language === "pt" ? "Seu nick:" : "Your nick:"}
              </div>
              <div className="flex-1">
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  type="text"
                  className="border border-gray-400 p-1 text-xs w-[180px] outline-none shadow-inner"
                  required
                />
                <p className="text-[10px] text-gray-400 mt-1 leading-snug">
                  {language === "pt"
                    ? "3-20 caracteres alfanuméricos, sem"
                    : "3-20 alphanumeric characters, no"}
                  <br />
                  {language === "pt"
                    ? "espaços, não use seu nome real"
                    : "spaces, do not use your real name"}
                </p>
              </div>
            </div>

            {/* Email removed as requested */}

            {/* Senha */}
            <div className="flex gap-4">
              <div className="w-28 text-right font-bold text-sm pt-1">
                {language === "pt" ? "Senha" : "Password"}
              </div>
              <div className="flex-1">
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  type="password"
                  className="border border-gray-400 p-1 text-xs w-[180px] outline-none shadow-inner"
                  required
                />
                <p className="text-[10px] text-gray-400 mt-1 leading-snug">
                  {language === "pt"
                    ? "6-20 caracteres, mínimo 6 letras e 2 números."
                    : "6-20 characters, minimum 6 letters and 2 numbers."}
                </p>
              </div>
            </div>

            {/* confirmar senha */}
            <div className="flex gap-4">
              <div className="w-28 text-right font-bold text-sm pt-1 whitespace-nowrap">
                {language === "pt" ? "confirmar senha:" : "confirm password:"}
              </div>
              <div className="flex-1 pb-2">
                <input
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  type="password"
                  className="border border-gray-400 p-1 text-xs w-[180px] outline-none shadow-inner"
                  required
                />
              </div>
            </div>

            <div className="flex gap-4 pl-[128px]">
              <div className="flex-1">
                {error && (
                  <p className="text-red-500 text-[10px] font-bold mb-2">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={isSubmittingAuth || signupCooldownSec > 0}
                  className="bg-[#009900] text-white px-5 py-2 text-sm shadow-[1px_1px_3px_rgba(0,0,0,0.3)] hover:brightness-110 active:translate-y-[1px] disabled:opacity-50 disabled:cursor-not-allowed"
                  style={{
                    fontFamily: '"Comic Sans MS", "Comic Sans", cursive',
                  }}
                >
                  {isSubmittingAuth
                    ? language === "pt"
                      ? "Criando..."
                      : "Creating..."
                    : signupCooldownSec > 0
                      ? language === "pt"
                        ? `Aguarde ${signupCooldownSec}s`
                        : `Wait ${signupCooldownSec}s`
                      : language === "pt"
                        ? "Criar conta"
                        : "Create account"}
                </button>
              </div>
            </div>
          </form>
        </div>

        {/* Right Column */}
        <div className="flex-[0.35] border-l border-gray-300 pl-6 pt-3 space-y-4">
          <div className="text-[13px]">
            {language === "pt"
              ? "Já criou uma conta,"
              : "Already created an account,"}{" "}
            <Link to={`${routePrefix}/login`} className="text-blue-600 hover:underline">
              {language === "pt" ? "Login" : "Login"}
            </Link>
          </div>

          <div className="border-t border-gray-300 w-full mb-4"></div>

          <p
            className="text-[13px] leading-relaxed text-black"
            style={{ fontFamily: '"Comic Sans MS", "Comic Sans", cursive' }}
          >
            {language === "pt" ? (
              <>
                Ao clicar em criar conta
                <br />
                você concorda com o{" "}
                <Link to={`${routePrefix}/tos`} className="text-blue-600 hover:underline">
                  TOS
                </Link>
                <br />e a{" "}
                <Link to={`${routePrefix}/privacy`} className="text-blue-600 hover:underline">
                  política de privacidade
                </Link>
                ,<br />
                nos não iremos
                <br />
                compartilhar seus dados
                <br />
                com terceiros
              </>
            ) : (
              <>
                By clicking create account
                <br />
                you agree to the{" "}
                <Link to={`${routePrefix}/tos`} className="text-blue-600 hover:underline">
                  TOS
                </Link>
                <br />
                and the{" "}
                <Link to={`${routePrefix}/privacy`} className="text-blue-600 hover:underline">
                  privacy policy
                </Link>
                ,<br />
                we will not
                <br />
                share your data
                <br />
                with third parties
              </>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}

function BonusRoundPage({ profile }: { profile: UserProfile | null }) {
  const { language } = useLanguage();
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith("/m/");
  const homeTarget = isMobileRoute ? "/m/home" : "/default";
  const [referrer, setReferrer] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorObj, setErrorObj] = useState("");

  // Protect page
  useEffect(() => {
    if (!profile) return;
    if (profile.referralCompleted) {
      navigate(homeTarget);
    }
  }, [profile, navigate, homeTarget]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setErrorObj("");
    setLoading(true);

    const refUsername = referrer.trim();
    if (!refUsername) {
      setErrorObj("Username cannot be empty");
      setLoading(false);
      return;
    }

    if (refUsername.toLowerCase() === profile.displayName.toLowerCase()) {
      setErrorObj(
        language === "pt"
          ? "Você não pode referir a si mesmo!"
          : "You cannot refer yourself!",
      );
      setLoading(false);
      return;
    }

    try {
      const usersRef = collection(db, "users");
      const cleanRef = refUsername.trim();
      let querySnap = await getDocs(query(usersRef, where("displayNameLower", "==", cleanRef.toLowerCase()), limit(1)));
      if (querySnap.empty) {
        querySnap = await getDocs(query(usersRef, where("displayName", "==", cleanRef), limit(1)));
      }

      if (querySnap.empty) {
        setErrorObj(
          language === "pt"
            ? "Nome de usuário não encontrado! Verifique a ortografia do nome do seu amigo."
            : "Username not found! Double check spelling.",
        );
        setLoading(false);
        return;
      }

      const friendDoc = querySnap.docs[0];
      const friendId = friendDoc.id;

      if (friendId === profile.uid) {
        setErrorObj(
          language === "pt"
            ? "Você não pode indicar a si mesmo!"
            : "You cannot refer yourself!",
        );
        setLoading(false);
        return;
      }

      const bonusAssetId = "96uhsqY7mhHibtGBEeaV";
      const myRef = doc(db, "users", profile.uid);
      const friendRef = doc(db, "users", friendId);

      await runTransaction(db, async (tx) => {
        const [mySnap, refSnap] = await Promise.all([tx.get(myRef), tx.get(friendRef)]);
        if (!mySnap.exists() || !refSnap.exists()) {
          throw new Error(language === "pt" ? "Perfil não encontrado." : "Profile not found.");
        }
        if (mySnap.data()?.referralCompleted) {
          throw new Error(language === "pt" ? "Você já resgatou sua indicação." : "Referral already completed.");
        }

        // 1. Give P$20 to current user (the referee), mark as completed
        tx.update(myRef, {
          parts: increment(20),
          referralCompleted: true,
        });

        // 2. Give P$40 and the bonus item '96uhsqY7mhHibtGBEeaV' to the referrer friend
        tx.update(friendRef, {
          parts: increment(40),
          inventory: arrayUnion(bonusAssetId),
        });
      });

      alert(
        language === "pt"
          ? "Indicação registrada! Você ganhou P$20 e seu amigo ganhou o item 96uhsqY7mhHibtGBEeaV e P$40!"
          : "Referral registered! You earned P$20 and your friend earned item 96uhsqY7mhHibtGBEeaV and P$40!",
      );

      navigate(homeTarget);
    } catch (err: any) {
      setErrorObj("Verification error: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSkip = async () => {
    if (!profile) return;
    try {
      await updateDoc(doc(db, "users", profile.uid), {
        referralCompleted: true,
      });
    } catch (err) {
      console.error(err);
    }
    navigate(homeTarget);
  };

  if (!profile || profile.referralCompleted) {
    return null;
  }

  return (
    <div className="flex flex-col items-center justify-center py-24 px-4 bg-white font-sans text-black select-none max-w-2xl mx-auto">
      <div className="w-full flex flex-col items-center text-center space-y-6">
        <h1
          className="text-[34px] font-normal text-black tracking-tight"
          style={{ fontFamily: "Inter, sans-serif" }}
        >
          Bonus Round
        </h1>

        <form
          onSubmit={handleSubmit}
          className="w-full max-w-md space-y-6 text-left"
        >
          <div className="flex flex-col md:flex-row items-baseline gap-2 md:gap-4">
            <label className="text-sm font-normal text-black md:w-20 text-right shrink-0">
              Referrer:
            </label>
            <div className="flex-1 w-full space-y-1">
              <input
                type="text"
                value={referrer}
                onChange={(e) => setReferrer(e.target.value)}
                disabled={loading}
                className="w-full border border-black p-2 text-sm bg-white text-black outline-none h-9 font-sans"
                required
              />
              <p className="text-[12px] text-black font-normal font-sans">
                If sent here by a friend, enter your friend's username
              </p>
            </div>
          </div>

          {errorObj && (
            <p className="text-red-600 font-bold text-xs text-center">
              {errorObj}
            </p>
          )}

          <div className="flex items-center gap-6 pl-0 md:pl-24 pt-2">
            <button
              type="submit"
              disabled={loading}
              className="px-6 py-3 bg-[#24ab38] border border-black text-white text-[24px] font-normal hover:brightness-105 active:translate-y-px cursor-pointer flex items-center justify-center select-none"
              style={{
                minWidth: "135px",
                height: "56px",
                fontFamily: "Inter, sans-serif",
              }}
            >
              {loading ? "..." : "Submit"}
            </button>
            <button
              type="button"
              onClick={handleSkip}
              className="text-gray-500 hover:text-black hover:underline text-sm font-normal cursor-pointer font-sans"
            >
              No thanks, skip this
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function BrowsePage() {
  const [activeTab, setActiveTab] = useState<"people" | "places">("places");
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [games, setGames] = useState<Game[]>([]);
  const [search, setSearch] = useState("");
  const navigate = useNavigate();

  useEffect(() => {
    const qUsers = query(collection(db, "users"), limit(50));
    const unsubUsers = onSnapshot(qUsers, (snap) => {
      setUsers(snap.docs.map((d) => d.data() as UserProfile));
    });

    const qGames = query(collection(db, "games"), limit(50));
    const unsubGames = onSnapshot(qGames, (snap) => {
      setGames(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Game));
    });

    return () => {
      unsubUsers();
      unsubGames();
    };
  }, []);

  const filteredGames = games.filter((g) =>
    g.title.toLowerCase().includes(search.toLowerCase()),
  );
  const filteredUsers = users.filter(
    (u) =>
      u.displayName.toLowerCase().includes(search.toLowerCase()) ||
      u.sequentialId?.toString() === search.trim(),
  );

  return (
    <div className="p-4 space-y-4">
      <div className="flex justify-center gap-4 text-blue-600 font-bold text-lg border-b border-gray-300 pb-2">
        <button
          onClick={() => setActiveTab("people")}
          className={`hover:underline ${activeTab === "people" ? "text-black" : ""}`}
        >
          People
        </button>
        <span className="text-gray-300">|</span>
        <button
          onClick={() => setActiveTab("places")}
          className={`hover:underline ${activeTab === "places" ? "text-black" : ""}`}
        >
          Places
        </button>
      </div>

      <div className="flex justify-center items-center gap-2 py-4">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="border border-gray-400 px-2 py-0.5 text-xs w-64"
          placeholder="Search..."
        />
        <button className="text-blue-600 text-xs font-bold hover:underline">
          Search
        </button>
      </div>

      <div className="border border-gray-300">
        <div className="grid grid-cols-12 bg-[#c0d3ff] border-b border-gray-300 text-[10px] font-bold p-1">
          <div className="col-span-6 px-2">Name</div>
          <div className="col-span-3 px-2">
            {activeTab === "places" ? "Creator" : "Status"}
          </div>
          <div className="col-span-3 px-2">
            {activeTab === "places" ? "Last Modified" : "Joined"}
          </div>
        </div>

        <div className="bg-white divide-y divide-gray-100">
          {activeTab === "places" &&
            filteredGames.map((game) => (
              <div
                key={game.id}
                className="grid grid-cols-12 items-center p-2 hover:bg-gray-50 cursor-pointer"
                onClick={() =>
                  navigate(`/games/${game.sequentialId || game.id}`)
                }
              >
                <div className="col-span-6 flex items-center gap-4 px-2">
                  <div className="w-24 aspect-video bg-gray-100 border border-gray-200 overflow-hidden">
                    <img
                      src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <span className="text-blue-600 font-bold text-xs hover:underline">
                    {game.title}
                  </span>
                </div>
                <div className="col-span-3 px-2 text-blue-600 text-[10px] hover:underline">
                  {game.creator}
                </div>
                <div className="col-span-3 px-2 text-[10px] text-gray-500">
                  {new Date(game.createdAt).toLocaleString()}
                </div>
              </div>
            ))}

          {activeTab === "people" &&
            filteredUsers.map((u) => (
              <div
                key={u.uid}
                className="grid grid-cols-12 items-center p-2 hover:bg-gray-50 cursor-pointer"
                onClick={() => navigate(`/user/${u.sequentialId || u.uid}`)}
              >
                <div className="col-span-6 flex items-center gap-4 px-2">
                  <div className="w-12 h-12 bg-gray-100 border border-gray-200">
                    <AvatarDisplay avatar={u.avatar} size="sm" />
                  </div>
                  <span className="text-blue-600 font-bold text-xs hover:underline">
                    {u.displayName}
                  </span>
                </div>
                <div className="col-span-3 px-2 text-gray-500 text-[10px]">
                  Member
                </div>
                <div className="col-span-3 px-2 text-[10px] text-gray-500">
                  {new Date(u.createdAt).toLocaleDateString()}
                </div>
              </div>
            ))}
        </div>
      </div>

      <div className="flex justify-center gap-2 text-[10px] text-blue-600 font-bold py-4">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
          <span key={n} className="cursor-pointer hover:underline">
            {n}
          </span>
        ))}
        <span className="cursor-pointer hover:underline">...</span>
      </div>
    </div>
  );
}

function GameDetailPage({
  user,
  profile,
}: {
  user: User | null;
  profile: UserProfile | null;
}) {
  const { id } = useParams();
  const { language } = useLanguage();
  const [game, setGame] = useState<Game | null>(null);
  const [onlineCount, setOnlineCount] = useState<number>(0);
  const [showDeleteModal, setShowDeleteModal] = useState(false);

  // Game editing states
  const [editingInfo, setEditingInfo] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDesc, setEditDesc] = useState("");
  const [editMaxPlayers, setEditMaxPlayers] = useState(6);
  const [editThumbnail, setEditThumbnail] = useState("");

  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith("/m/");
  const routePrefix = isMobileRoute ? "/m" : "";

  useEffect(() => {
    if (!game?.id) return;
    let active = true;
    const pollGameCount = async () => {
      const counts = await fetchOnlinePlayerCounts();
      if (!active) return;
      const count =
        counts[game.id] ||
        (game.sequentialId ? counts[String(game.sequentialId)] : 0) ||
        0;
      setOnlineCount(count);
    };
    pollGameCount();
    const timer = setInterval(pollGameCount, 6000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [game?.id, game?.sequentialId]);

  useEffect(() => {
    if (!id || id === "template") return;

    const isNumeric = /^\d+$/.test(id);
    let isCancelled = false;
    let unsubProduct: () => void = () => {};

    const loadGame = async () => {
      try {
        if (isNumeric) {
          const q = query(
            collection(db, "games"),
            where("sequentialId", "==", parseInt(id, 10)),
            limit(1),
          );
          const snap = await getDocs(q);
          if (isCancelled) return;
          if (!snap.empty) {
            const docSnap = snap.docs[0];
            const gameData = { id: docSnap.id, ...docSnap.data() } as Game;
            setGame(gameData);
            setEditTitle(gameData.title);
            setEditDesc(gameData.description || "");
            setEditMaxPlayers(gameData.maxPlayers || 6);
            setEditThumbnail(gameData.thumbnail || "");

            // Listen for changes
            unsubProduct = onSnapshot(
              doc(db, "games", docSnap.id),
              (updatedSnap) => {
                if (updatedSnap.exists()) {
                  const updatedGameData = {
                    id: updatedSnap.id,
                    ...updatedSnap.data(),
                  } as Game;
                  setGame(updatedGameData);
                }
              },
              (err) => {
                console.error("Error listening to game doc:", err);
              },
            );
          } else {
            setGame(null);
          }
        } else {
          unsubProduct = onSnapshot(
            doc(db, "games", id),
            (docSnap) => {
              if (docSnap.exists()) {
                const gameData = { id: docSnap.id, ...docSnap.data() } as Game;
                setGame(gameData);
                setEditTitle(gameData.title);
                setEditDesc(gameData.description || "");
                setEditMaxPlayers(gameData.maxPlayers || 6);
                setEditThumbnail(gameData.thumbnail || "");
                if (gameData.sequentialId) {
                  navigate(`${routePrefix}/games/${gameData.sequentialId}`, { replace: true });
                }
              } else {
                setGame(null);
              }
            },
            (err) => {
              console.error("Error listening to game doc:", err);
            },
          );
        }
      } catch (err) {
        console.error("Error loading game:", err);
      }
    };

    loadGame();
    return () => {
      isCancelled = true;
      unsubProduct();
    };
  }, [id]);

  const isOwner = !!(
    profile?.uid &&
    game?.creatorId &&
    profile.uid === game.creatorId
  );
  const isOwnerOrAdmin = isOwner || !!profile?.isAdmin;

  const handleDelete = async () => {
    if (!user || !isOwner) {
      alert(
        language === "pt"
          ? "Apenas o dono do mapa pode deletar este mundo."
          : "Only the owner of the map can delete this world.",
      );
      return;
    }
    await deleteDoc(doc(db, "games", game!.id));
    setShowDeleteModal(false);
    navigate(`${routePrefix}/games`);
  };

  const handleReport = async () => {
    if (!game) return;
    if (!user) {
      alert(language === "pt" ? "Faça login para denunciar um jogo." : "Please log in to report a game.");
      return;
    }
    const promptFn = (window as any).customPrompt || window.prompt;
    const reason = await promptFn(
      language === "pt"
        ? `Qual o motivo da denúncia para o jogo "${game.title}"?`
        : `What is the reason for reporting "${game.title}"?`
    );
    if (!reason || !reason.trim()) return;

    try {
      await addDoc(collection(db, "reports"), {
        targetType: "game",
        targetId: game.id,
        targetName: game.title || "",
        category: "Inappropriate Content / Behavior",
        details: reason.trim(),
        reporterId: user.uid,
        reporterName: profile?.displayName || user.displayName || "User",
        createdAt: serverTimestamp(),
        status: "pending"
      });
      alert(language === "pt" ? "Denúncia enviada com sucesso aos moderadores." : "Report submitted successfully to moderators.");
    } catch (err: any) {
      alert(language === "pt" ? "Falha ao enviar denúncia: " + err.message : "Failed to submit report: " + err.message);
    }
  };

  const handleSaveGameInfo = async () => {
    if (!game) return;
    if (!isOwnerOrAdmin) {
      alert(
        language === "pt"
          ? "Você não tem permissão para editar os detalhes deste jogo."
          : "You do not have permission to edit this game's details.",
      );
      return;
    }

    const maxPlayersVal = Number(editMaxPlayers);
    if (isNaN(maxPlayersVal) || maxPlayersVal < 1) {
      alert(
        language === "pt"
          ? "A capacidade máxima de jogadores deve ser de pelo menos 1."
          : "Maximum player capacity must be at least 1.",
      );
      return;
    }

    const rawTitle = editTitle.trim();
    if (!rawTitle) {
      alert(
        language === "pt"
          ? "O título do jogo não pode ficar vazio."
          : "Game title cannot be empty.",
      );
      return;
    }

    const titleError = await validateContentName(rawTitle, 60);
    if (titleError) {
      alert(
        language === "pt"
          ? `O título contém palavras não permitidas: ${titleError}`
          : `The title contains disallowed words: ${titleError}`,
      );
      return;
    }

    const cleanTitle = await filterBadWords(rawTitle);
    const cleanDesc = editDesc.trim() ? await filterBadWords(editDesc.trim()) : "No description";

    const cleanThumb = editThumbnail.trim();
    if (cleanThumb && !isValidUrl(cleanThumb)) {
      alert(
        language === "pt"
          ? "A URL da miniatura precisa usar http://, https:// ou caminho relativo válido."
          : "Thumbnail URL must use http://, https://, or a valid relative path.",
      );
      return;
    }

    try {
      const gameRef = doc(db, "games", game.id);
      await updateDoc(gameRef, {
        title: cleanTitle,
        description: cleanDesc,
        maxPlayers: maxPlayersVal,
        thumbnail: cleanThumb,
      });
      setEditingInfo(false);
      alert(
        language === "pt"
          ? "Detalhes do jogo atualizados com sucesso!"
          : "Game details updated successfully!",
      );
    } catch (err: any) {
      alert(
        (language === "pt"
          ? "Falha ao salvar alterações: "
          : "Failed to save changes: ") + err.message,
      );
    }
  };

  const handlePlayClick = async () => {
    if (!game) return;

    // Save to recents inside localStorage
    const recent = JSON.parse(localStorage.getItem("brickla_recent") || "[]");
    const updated = [
      game.id,
      ...recent.filter((id: string) => id !== game.id),
    ].slice(0, 5);
    localStorage.setItem("brickla_recent", JSON.stringify(updated));

    // Increment visits when starting the game ONLY if the player is NOT the game owner
    const currentUid = user?.uid || profile?.uid || auth.currentUser?.uid;
    const isGameOwner = !!(currentUid && game.creatorId && currentUid === game.creatorId);
    const sessionKey = `visited_${game.id}`;
    if (!isGameOwner && !sessionStorage.getItem(sessionKey)) {
      try {
        if (!auth.currentUser) {
          await ensureAnonymousAuth();
        }
        const gameRef = doc(db, "games", game.id);
        const snap = await getDoc(gameRef);
        if (snap.exists()) {
          const data = snap.data();
          const authedUid = auth.currentUser?.uid || currentUid;
          if (!authedUid || data.creatorId !== authedUid) {
            const now = Date.now();
            const oneWeek = 7 * 24 * 60 * 60 * 1000;
            const updateData: any = { visits: (data.visits || 0) + 1 };

            if (!data.lastVisitReset || now - data.lastVisitReset > oneWeek) {
              updateData.weeklyVisits = 1;
              updateData.lastVisitReset = now;
            } else {
              updateData.weeklyVisits = (data.weeklyVisits || 0) + 1;
            }

            await updateDoc(gameRef, updateData);
            sessionStorage.setItem(sessionKey, "true");
            localStorage.setItem(`brickla_visited_lock_${game.id}`, String(now));
          }
        }
      } catch (e) {
        console.error("Error incrementing visits on play", e);
      }
    }

    const openExternalGameWindow = (playUrl: string) => {
      const targetUrl = isMobileRoute
        ? `/m${playUrl}${playUrl.includes("?") ? "&" : "?"}mobile=1`
        : playUrl;
      if (isMobileRoute || isRunningInPwa()) {
        navigate(targetUrl);
        return;
      }
      const windowFeatures = "width=1280,height=720,resizable=yes,scrollbars=no,status=no,toolbar=no,menubar=no,location=no";
      const winName = profile?.uid
        ? `brickla_game_${game.sequentialId || game.id}`
        : `brickla_game_${game.sequentialId || game.id}_${Date.now()}`;
      const newWin = window.open(targetUrl, winName, windowFeatures);
      if (!newWin || newWin.closed || typeof newWin.closed === "undefined") {
        const tabWin = window.open(targetUrl, "_blank");
        if (!tabWin || tabWin.closed || typeof tabWin.closed === "undefined") {
          navigate(targetUrl);
        }
      } else {
        newWin.focus();
      }
    };

    const maxP = game.maxPlayers || 6;
    if (maxP === 1) {
      openExternalGameWindow(`/play/${game.sequentialId || game.id}?mode=play`);
      return;
    }

    try {
      const targetServerId = await allocateOrFindServerId(game.id, maxP);
      const guestUid = !profile?.uid ? (auth.currentUser?.uid || `guest_${Math.random().toString(36).substring(2, 8)}`) : '';
      const guestName = !profile?.uid ? `Guest${Math.floor(Math.random() * 900) + 100}` : '';
      const guestParams = !profile?.uid
        ? `&guestUid=${encodeURIComponent(guestUid)}&guestName=${encodeURIComponent(guestName)}`
        : '';
      openExternalGameWindow(`/play/${game.sequentialId || game.id}?mode=play&serverId=${encodeURIComponent(targetServerId)}${guestParams}`);
    } catch (err) {
      console.error("Error allocating dedicated game server:", err);
      openExternalGameWindow(`/play/${game.sequentialId || game.id}?mode=play&serverId=auto`);
    }
  };

  if (!game)
    return (
      <div className="p-20 text-center font-bold text-gray-400">
        {language === "pt" ? "Carregando mundo..." : "Loading world..."}
      </div>
    );

  return (
    <div className="space-y-6 select-none font-sans p-2">
      {isMobileRoute && (
        <div className="flex items-center gap-1 text-[11px]">
          <Link to="/m/games" className="text-blue-600 hover:underline font-bold">
            &larr; {language === "pt" ? "Voltar para Jogos" : "Back to Games"}
          </Link>
        </div>
      )}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="classic-box max-w-sm w-full shadow-2xl">
            <div className="classic-box-header">
              {language === "pt" ? "Deletar Mundo" : "Delete World"}
            </div>
            <div className="classic-box-content space-y-6">
              <p className="text-gray-500">
                {language === "pt"
                  ? `Tem certeza de que deseja deletar "${game.title}"? Esta ação não pode ser desfeita.`
                  : `Are you sure you want to delete "${game.title}"? This action cannot be undone.`}
              </p>
              <div className="flex gap-3 justify-end">
                <button
                  onClick={() => setShowDeleteModal(false)}
                  className="btn-classic"
                >
                  {language === "pt" ? "Cancelar" : "Cancel"}
                </button>
                <button
                  onClick={handleDelete}
                  className="btn-classic bg-red-500 text-white border-red-700"
                >
                  {language === "pt" ? "Deletar" : "Delete"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Connected and Slanted Header with Main Container wrapper */}
      <div className="relative">
        {/* Slanted Title Header Banner */}
        <div
          className="bg-[#333333] text-white px-4 py-2 text-xs font-bold font-sans uppercase tracking-wider relative flex justify-between items-center"
          style={{
            clipPath: "polygon(0% 0%, 96% 0%, 100% 100%, 0% 100%)",
            width: "100.2%",
          }}
        >
          <span>{filterBadWords(game.title)}</span>
          {isOwner && (
            <div className="flex gap-2 z-10 font-sans">
              <button
                onClick={() => setEditingInfo(!editingInfo)}
                className="px-2 py-0.5 border border-gray-400 bg-white text-gray-800 text-[9px] uppercase font-black cursor-pointer hover:bg-gray-100"
              >
                {editingInfo
                  ? language === "pt"
                    ? "Cancelar"
                    : "Cancel"
                  : language === "pt"
                    ? "Editar Info"
                    : "Edit Info"}
              </button>
              <button
                onClick={() => setShowDeleteModal(true)}
                className="px-2 py-0.5 border border-red-500 bg-red-500 text-white text-[9px] uppercase font-black cursor-pointer hover:bg-red-600"
              >
                {language === "pt" ? "Deletar" : "Delete"}
              </button>
            </div>
          )}
        </div>

        {/* Main Container styled beautifully in light grey block */}
        <div className="bg-[#eeeeee] border-b border-l border-r border-[#666666]/30 p-6 rounded-b-sm">
          <div className="grid grid-cols-12 gap-6">
            {/* Left Column (60% width - Desktop, full width - Mobile) */}
            <div className="col-span-12 md:col-span-7 space-y-4">
              {/* Big Screenshot Card */}
              <div className="w-full aspect-video bg-white border border-gray-300 relative overflow-hidden shadow-xs">
                <img
                  src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)}
                  className="w-full h-full object-cover"
                  alt={game.title}
                  referrerPolicy="no-referrer"
                />
              </div>

              {/* Play and Studio Image Buttons */}
              <div className="flex justify-center items-center gap-4 pt-2 h-16">
                <button
                  onClick={handlePlayClick}
                  className="hover:brightness-110 active:scale-95 transition-all h-full flex justify-center"
                >
                  <img 
                    src="https://res.cloudinary.com/dpa0gyvup/image/upload/v1786582325/Play_mro7bq.png" 
                    alt="Play" 
                    className="h-full w-auto object-contain" 
                  />
                </button>

                {isOwner && (
                  <button
                    onClick={() => {
                      const playUrl = `${routePrefix}/play/${game.sequentialId || game.id}?mode=edit${isMobileRoute ? "&mobile=1" : ""}`;
                      if (isMobileRoute || isRunningInPwa()) {
                        navigate(playUrl);
                        return;
                      }
                      const windowFeatures = "width=1280,height=720,resizable=yes,scrollbars=no,status=no,toolbar=no,menubar=no,location=no";
                      const winName = `brickla_studio_${game.sequentialId || game.id}`;
                      const newWin = window.open(playUrl, winName, windowFeatures);
                      if (!newWin || newWin.closed || typeof newWin.closed === "undefined") {
                        window.open(playUrl, "_blank");
                      } else {
                        newWin.focus();
                      }
                    }}
                    className="hover:brightness-110 active:scale-95 transition-all h-full flex justify-center"
                  >
                    <img 
                      src="https://res.cloudinary.com/dpa0gyvup/image/upload/v1786582325/Edit_xaxpol.png" 
                      alt="Studio" 
                      className="h-full w-auto object-contain" 
                    />
                  </button>
                )}
              </div>
            </div>

            {/* Right Column (40% width - Desktop, full width - Mobile) */}
            <div className="col-span-12 md:col-span-5 flex flex-col justify-between min-h-[300px]">
              <div className="space-y-4">
                {editingInfo ? (
                  /* Editable Form when Editing is enabled */
                  <div className="space-y-3 bg-white border border-gray-300 p-4 shadow-sm font-sans text-xs">
                    <h4 className="font-bold text-gray-700 uppercase border-b pb-1 text-[10px]">
                      Edit Game Details
                    </h4>

                    <div className="space-y-1">
                      <label className="font-semibold text-gray-600 block text-[10px]">
                        Title:
                      </label>
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full border border-gray-300 p-1.5 text-xs outline-none bg-white text-gray-800 focus:border-blue-500 shadow-inner"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-gray-600 block text-[10px]">
                        Description:
                      </label>
                      <textarea
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        className="w-full h-24 border border-gray-300 p-1.5 text-xs outline-none bg-white text-gray-800 focus:border-blue-500 shadow-inner resize-none"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-gray-600 block text-[10px]">
                        Thumb:
                      </label>
                      <input
                        type="file"
                        accept="image/*"
                        className="text-[10px] w-full border border-gray-300 p-1 bg-white"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const url = await uploadToCloudinary(file);
                            setEditThumbnail(url);
                          } catch (err: any) {
                            alert("Error uploading image: " + err.message);
                          }
                        }}
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="font-semibold text-gray-600 block text-[10px]">
                        Max Players:
                      </label>
                      <input
                        type="number"
                        value={editMaxPlayers}
                        onChange={(e) =>
                          setEditMaxPlayers(Number(e.target.value))
                        }
                        className="w-full border border-gray-300 p-1.5 text-xs outline-none bg-white text-gray-800 focus:border-blue-500 shadow-inner"
                      />
                    </div>

                    <div className="flex gap-2 pt-1.5 justify-end">
                      <button
                        onClick={() => setEditingInfo(false)}
                        className="border border-gray-400 px-3 py-1 bg-white hover:bg-gray-100 font-bold font-sans text-[10px]"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleSaveGameInfo}
                        className="border border-green-600 px-4 py-1 bg-[#28b43f] text-white hover:brightness-105 font-bold font-sans text-[10px]"
                      >
                        Save Changes
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Static Creator Card Details */
                  <>
                    <div className="flex items-center gap-4 bg-[#fcfcfc]/80 border border-gray-300 p-3 shadow-inner rounded-sm">
                      {/* Small creator rendering square resolved directly from creatorId */}
                      <div className="w-14 h-14 bg-white border border-gray-300 flex items-center justify-center p-1 shadow-sm shrink-0 overflow-hidden">
                        <AvatarDisplay
                          userId={game.creatorId}
                          size="sm"
                        />
                      </div>

                      {/* Creator properties */}
                      <div className="space-y-0.5 text-[11px] leading-tight text-gray-600">
                        <div>
                          <span className="font-bold">
                            {language === "pt" ? "Criador: " : "Creator: "}
                          </span>
                          <Link
                            to={`${routePrefix}/user/${game.creatorId}`}
                            className="text-blue-600 font-bold hover:underline"
                          >
                            <CreatorName userId={game.creatorId} fallback={game.creator} />
                          </Link>
                        </div>
                        <div>
                          <span className="font-bold">
                            {language === "pt" ? "Criado em: " : "Created: "}
                          </span>
                          <span className="text-gray-800 font-semibold">
                            {new Date(game.createdAt).toLocaleDateString()}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold">
                            {language === "pt" ? "Visitas: " : "Visited: "}
                          </span>
                          <span className="text-gray-800 font-semibold">
                            {game.visits || 0}{" "}
                            {language === "pt" ? "vezes" : "times"}
                          </span>
                        </div>
                        {(game.maxPlayers || 6) > 1 && (
                          <div>
                            <span className="font-bold">
                              {language === "pt" ? "Jogadores online: " : "Players online: "}
                            </span>
                            <span className="text-gray-800 font-semibold">
                              {onlineCount}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <hr className="border-gray-300" />

                    {/* Description segment */}
                    <div className="space-y-1">
                      <span className="font-bold text-[11px] text-gray-700 block">
                        {language === "pt" ? "Descrição:" : "Description:"}
                      </span>
                      <div className="border border-gray-300 bg-white p-3 min-h-[140px] shadow-inner rounded-sm text-[11px] text-gray-800 leading-normal whitespace-pre-wrap font-sans">
                        {game.description && game.description.trim()
                          ? filterBadWords(game.description)
                          : "No description"}
                      </div>
                    </div>
                  </>
                )}
              </div>

              {/* Bottom options including report button */}
              {!editingInfo && (
                <div className="flex justify-between items-end pt-4 font-sans">
                  <span className="text-[9px] text-gray-400">
                    {language === "pt" ? "Máx. Jogadores: " : "Max Players: "}
                    <span className="font-bold">{game.maxPlayers || 6}</span>
                  </span>
                  <button
                    onClick={handleReport}
                    className="text-red-600 font-bold hover:underline text-[9px] uppercase cursor-pointer"
                  >
                    {language === "pt" ? "Denunciar!" : "Report!"}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Multiplayer Servers Section */}
      <MultiplayerServerList game={game} profile={profile} onPlayClick={handlePlayClick} />
    </div>
  );
}

function PlayPage({
  user,
  profile,
}: {
  user: User | null;
  profile: UserProfile | null;
}) {
  const { id } = useParams();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const isMobileRoute =
    location.pathname.startsWith("/m/") || searchParams.get("mobile") === "1";
  const routePrefix = isMobileRoute ? "/m" : "";
  const requestedMode = (searchParams.get("mode") as 'play' | 'edit') || 'play';
  const { language } = useLanguage();
  const [game, setGame] = useState<Game | null>(null);
  const navigate = useNavigate();
  const initialMode =
    requestedMode === 'edit' &&
    game &&
    (user || profile) &&
    (
      (game.creatorId && (user?.uid === game.creatorId || profile?.uid === game.creatorId)) ||
      profile?.isAdmin === true ||
      profile?.role === 'co' ||
      profile?.role === 'dev' ||
      profile?.role === 'mod'
    )
      ? 'edit'
      : 'play';

  useEffect(() => {
    if (!id || id === "template") return;

    const isNumeric = /^\d+$/.test(id);
    let isCancelled = false;
    let unsubProduct: () => void = () => {};

    const sanitizePlayGame = (raw: Game): Game => {
      if (requestedMode !== 'edit' && Number(raw.maxPlayers ?? 6) !== 1) {
        return { ...raw, mapData: [] };
      }
      return raw;
    };

    const loadGame = async () => {
      try {
        if (isNumeric) {
          const q = query(
            collection(db, "games"),
            where("sequentialId", "==", parseInt(id, 10)),
            limit(1),
          );
          const snap = await getDocs(q);
          if (isCancelled) return;
          if (!snap.empty) {
            const docSnap = snap.docs[0];
            const gameData = { id: docSnap.id, ...docSnap.data() } as Game;
            setGame(sanitizePlayGame(gameData));

            // Listen for changes
            unsubProduct = onSnapshot(
              doc(db, "games", docSnap.id),
              (updatedSnap) => {
                if (updatedSnap.exists()) {
                  setGame(
                    sanitizePlayGame({
                      id: updatedSnap.id,
                      ...updatedSnap.data(),
                    } as Game),
                  );
                }
              },
              (err) => {
                console.error("Error listening to game in play:", err);
              },
            );
          } else {
            setGame(null);
          }
        } else {
          unsubProduct = onSnapshot(
            doc(db, "games", id),
            (docSnap) => {
              if (docSnap.exists()) {
                setGame(sanitizePlayGame({ id: docSnap.id, ...docSnap.data() } as Game));
              } else {
                setGame(null);
              }
            },
            (err) => {
              console.error("Error listening to game in play:", err);
            },
          );
        }
      } catch (err) {
        console.error("Error loading game in play:", err);
      }
    };

    loadGame();
    return () => {
      isCancelled = true;
      unsubProduct();
    };
  }, [id]);

  // Ensure visits increment when a non-owner joins via Server List or direct /play link
  useEffect(() => {
    if (!game?.id || requestedMode === 'edit') return;
    const currentUid = user?.uid || profile?.uid || auth.currentUser?.uid;
    if (currentUid && game.creatorId && currentUid === game.creatorId) return;

    const sessionKey = `visited_${game.id}`;
    const lockTime = Number(localStorage.getItem(`brickla_visited_lock_${game.id}`) || 0);
    if (sessionStorage.getItem(sessionKey) || Date.now() - lockTime < 15000) {
      sessionStorage.setItem(sessionKey, "true");
      return;
    }

    sessionStorage.setItem(sessionKey, "true");
    localStorage.setItem(`brickla_visited_lock_${game.id}`, String(Date.now()));

    (async () => {
      try {
        if (!auth.currentUser) {
          await ensureAnonymousAuth();
        }
        const gameRef = doc(db, "games", game.id);
        const snap = await getDoc(gameRef);
        if (snap.exists()) {
          const data = snap.data();
          const activeUid = user?.uid || profile?.uid || auth.currentUser?.uid;
          if (activeUid && data.creatorId && activeUid === data.creatorId) return;
          const now = Date.now();
          const oneWeek = 7 * 24 * 60 * 60 * 1000;
          const updateData: any = { visits: (data.visits || 0) + 1 };
          if (!data.lastVisitReset || now - data.lastVisitReset > oneWeek) {
            updateData.weeklyVisits = 1;
            updateData.lastVisitReset = now;
          } else {
            updateData.weeklyVisits = (data.weeklyVisits || 0) + 1;
          }
          await updateDoc(gameRef, updateData);
        }
      } catch (e) {
        console.error("Error incrementing visit in PlayPage:", e);
      }
    })();
  }, [game?.id, game?.creatorId, requestedMode, user?.uid, profile?.uid]);

  if (!game) {
    return (
      <GameLoadingScreen
        title={language === "pt" ? "Carregando Jogo..." : "Loading Game..."}
        creatorName=""
        onLeave={() => {
          if (window.opener && !isRunningInPwa()) {
            window.close();
          }
          navigate(`${routePrefix}/games`);
        }}
      />
    );
  }

  return (
    <ErrorBoundary
      fallback={
        <div className="w-screen h-screen flex flex-col items-center justify-center bg-[#181c24] text-white p-6 text-center">
          <p className="text-base font-bold mb-3">
            {language === 'pt' ? 'Ocorreu um erro inesperado na interface do jogo.' : 'An unexpected error occurred in the game interface.'}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-4 py-2 rounded bg-[#00a859] text-white text-sm font-semibold"
          >
            {language === 'pt' ? 'Recarregar Jogo' : 'Reload Game'}
          </button>
        </div>
      }
    >
      <GameCanvas
        game={game}
        profile={profile}
        initialMode={initialMode}
        onLeave={() => {
          if (window.opener && !isRunningInPwa()) {
            window.close();
          }
          navigate(`${routePrefix}/games/${game.sequentialId || game.id || id}`);
        }}
      />
    </ErrorBoundary>
  );
}

function AdminPanel({
  profile,
  globalSettings,
}: {
  profile: UserProfile | null;
  globalSettings: any;
}) {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [games, setGames] = useState<Game[]>([]);
  const [assets, setAssets] = useState<ClothingItem[]>([]);
  const [reports, setReports] = useState<any[]>([]);
  const [reportSearch, setReportSearch] = useState("");
  const [reportFilter, setReportFilter] = useState<"all" | "in_game" | "game" | "asset">("all");
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [activeTab, setActiveTab] = useState<
    | "dashboard"
    | "users"
    | "moderation_queue"
    | "reports"
    | "database_editor"
    | "server_controls"
    | "site_banners"
    | "audit_logs"
  >("dashboard");

  // Site Banners state
  const [adminBanners, setAdminBanners] = useState<SiteBanner[]>(() => {
    return Array.isArray(globalSettings?.siteBanners)
      ? globalSettings.siteBanners
      : [];
  });
  const [isSavingBanners, setIsSavingBanners] = useState(false);
  const [bannerSaveSuccess, setBannerSaveSuccess] = useState(false);

  // Database Editor specific states
  const [selectedCollection, setSelectedCollection] = useState<
    "users" | "games" | "assets" | "reports"
  >("users");
  const [dbDocs, setDbDocs] = useState<any[]>([]);
  const [dbSearch, setDbSearch] = useState("");
  const [editingDocId, setEditingDocId] = useState<string | null>(null);
  const [editingDocJson, setEditingDocJson] = useState("");

  // Form states
  const [announcement, setAnnouncement] = useState("");
  const [announcementTitle, setAnnouncementTitle] = useState("");
  const [announcementAuthor, setAnnouncementAuthor] = useState("");
  const [userSearch, setUserSearch] = useState("");
  const [showWarnModal, setShowWarnModal] = useState<UserProfile | null>(null);
  const [warnReason, setWarnReason] = useState("");
  const [showBanModal, setShowBanModal] = useState<UserProfile | null>(null);
  const [banDuration, setBanDuration] = useState<string>("1");
  const [banReason, setBanReason] = useState("");
  const [givePartsUser, setGivePartsUser] = useState<UserProfile | null>(null);
  const [givePartsAmount, setGivePartsAmount] = useState<string>("100");

  // Advanced Tools states
  const [advBanId, setAdvBanId] = useState("");
  const [advBanDuration, setAdvBanDuration] = useState("1");
  const [advBanReason, setAdvBanReason] = useState("");

  const [advForceNameId, setAdvForceNameId] = useState("");
  const [advForceNameVal, setAdvForceNameVal] = useState("");

  const [advPriceAssetId, setAdvPriceAssetId] = useState("");
  const [advPriceVal, setAdvPriceVal] = useState("");

  const [advGiveAssetUserId, setAdvGiveAssetUserId] = useState("");
  const [advGiveAssetId, setAdvGiveAssetId] = useState("");

  const [bannedAssetId, setBannedAssetId] = useState("");
  const [bannedMapId, setBannedMapId] = useState("");
  const [isFixingLibrary, setIsFixingLibrary] = useState(false);

  const [logSearch, setLogSearch] = useState("");
  const [logActionFilter, setLogActionFilter] = useState("");

  // ----------------------------------------------------
  // BRICKLA ADMIN STATES
  // ----------------------------------------------------
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const [forbiddenWords, setForbiddenWords] = useState<string[]>([
    "hacker",
    "exploit",
    "bypass",
    "scam",
    "free robux",
    "polytoria-sucks",
    "ass",
    "bastard",
    "fuck",
    "shit",
  ]);
  const [wordToAdd, setWordToAdd] = useState("");
  const [rconCmd, setRconCmd] = useState("");
  const [rconLogs, setRconLogs] = useState<string[]>([
    "=== CONSOLE DE COMANDO REMOTO DO SERVIDOR (RCON) ===",
    "Comandos Disponíveis:",
    "  /giftall [quantidade]          - Envia partes para todos",
    "  /announce [mensagem]           - Publica um ticker no topo",
    "  /kick [id-ou-nome]             - Chuta usuário do servidor",
    "  /maintenance [true/false]      - Alterna o Modo de Manutenção",
    "  /event [nome-evento]           - Dispara um evento virtual global",
    "  /clear                         - Limpar prompt do console",
    "",
  ]);
  const [internalNote, setInternalNote] = useState("");

  // Create Item Form states
  const [newItemName, setNewItemName] = useState("");
  const [newItemType, setNewItemType] = useState<
    "hat" | "face" | "shirtv2" | "tshirt" | "shirt" | "other"
  >("hat");
  const [newItemPrice, setNewItemPrice] = useState("100");
  const [newItemDesc, setNewItemDesc] = useState("");
  const [newItemImgUrl, setNewItemImgUrl] = useState("");

  const { language } = useLanguage();
  const navigate = useNavigate();

  // Get Admin/role level
  const adminRole = profile?.role || (profile?.isAdmin ? "co" : null);

  useEffect(() => {
    if (!adminRole) {
      navigate("/");
      return;
    }

    const unsubUsers = onSnapshot(collection(db, "users"), async (snap) => {
      const fetchedUsers = snap.docs.map((d) => {
        const raw = { ...d.data() } as any;
        delete raw.birthday;
        delete raw.gender;
        delete raw.email;
        delete raw.lastLoginIp;
        return raw as UserProfile;
      });
      setUsers(fetchedUsers);

      // Background auto-repair for users with legacy huge sequentialIds (timestamps)
      for (const u of fetchedUsers) {
        if (u.sequentialId && u.sequentialId > 1000000000) {
          console.log("Admin auto-repair triggered for user:", u.displayName, "with legacy ID:", u.sequentialId);
          try {
            const nextId = await getNextId("users");
            if (nextId && nextId < 1000000000) {
              await updateDoc(doc(db, "users", u.uid), {
                sequentialId: nextId
              });
              console.log("Admin successfully repaired user", u.displayName, "to sequentialId:", nextId);
            }
          } catch (err) {
            console.error("Admin auto-repair failed for user:", u.displayName, err);
          }
        }
      }
    });

    const unsubGames = onSnapshot(collection(db, "games"), (snap) => {
      setGames(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Game));
    });

    const unsubAssets = onSnapshot(collection(db, "assets"), (snap) => {
      setAssets(
        snap.docs.map((d) => ({ id: d.id, ...d.data() }) as ClothingItem),
      );
    });

    const unsubReports = onSnapshot(collection(db, "reports"), (snap) => {
      setReports(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
    });

    const unsubLogs = onSnapshot(collection(db, "audit_logs"), (snap) => {
      const logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      logs.sort(
        (a: any, b: any) =>
          new Date(b.timestamp || 0).getTime() -
          new Date(a.timestamp || 0).getTime(),
      );
      setAuditLogs(logs);
    });

    return () => {
      unsubUsers();
      unsubGames();
      unsubAssets();
      unsubReports();
      unsubLogs();
    };
  }, [adminRole, navigate]);

  // Sync chosen collection state inside database editor (never expose player PII even to CO)
  useEffect(() => {
    if (adminRole !== "co" || activeTab !== "database_editor") return;
    const unsubColl = onSnapshot(collection(db, selectedCollection), (snap) => {
      setDbDocs(
        snap.docs.map((d) => {
          const data = { id: d.id, ...d.data() } as any;
          if (selectedCollection === "users") {
            delete data.birthday;
            delete data.gender;
            delete data.email;
            delete data.lastLoginIp;
          }
          return data;
        })
      );
    });
    return unsubColl;
  }, [selectedCollection, activeTab, adminRole]);

  // Sync site banners from global settings
  useEffect(() => {
    if (Array.isArray(globalSettings?.siteBanners)) {
      setAdminBanners(globalSettings.siteBanners);
    }
  }, [globalSettings?.siteBanners]);

  const handleAddBanner = () => {
    if (adminBanners.length >= 3) {
      alert(
        language === "pt"
          ? "Você só pode criar até 3 avisos simultâneos."
          : "You can only have up to 3 banners active simultaneously."
      );
      return;
    }
    const newBanner: SiteBanner = {
      id: "banner_" + Date.now().toString(36) + "_" + Math.random().toString(36).substring(2, 6),
      text: "",
      bgColor: "#cc0000",
      enabled: true,
      createdAt: new Date().toISOString(),
    };
    setAdminBanners((prev) => [...prev, newBanner]);
  };

  const handleUpdateBanner = (index: number, updates: Partial<SiteBanner>) => {
    setAdminBanners((prev) =>
      prev.map((b, i) => (i === index ? { ...b, ...updates } : b))
    );
  };

  const handleRemoveBanner = (index: number) => {
    setAdminBanners((prev) => prev.filter((_, i) => i !== index));
  };

  const handleMoveBanner = (index: number, direction: "up" | "down") => {
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= adminBanners.length) return;
    const copy = [...adminBanners];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    setAdminBanners(copy);
  };

  const handleSaveSiteBanners = async () => {
    setIsSavingBanners(true);
    try {
      const cleanBanners = adminBanners.map((b) => ({
        id: b.id || "banner_" + Math.random().toString(36).substring(2, 8),
        text: (b.text || "").trim(),
        bgColor: b.bgColor || "#cc0000",
        link: (b.link || "").trim(),
        enabled: b.enabled !== false,
        createdAt: b.createdAt || new Date().toISOString(),
      }));

      await handleUpdateSystemSettings({
        siteBanners: sanitizeForFirestore(cleanBanners),
      });
      setBannerSaveSuccess(true);
      setTimeout(() => setBannerSaveSuccess(false), 3000);
      alert(
        language === "pt"
          ? "Avisos do site salvos com sucesso!"
          : "Site notices saved successfully!"
      );
    } catch (err: any) {
      console.error("Failed to save site banners:", err);
      alert("Falha ao salvar avisos: " + (err.message || String(err)));
    } finally {
      setIsSavingBanners(false);
    }
  };

  const logAudit = async (
    action: string,
    targetName: string,
    targetId: string,
    details: string,
  ) => {
    try {
      await addDoc(collection(db, "audit_logs"), {
        action,
        actor: profile?.displayName || "Staff",
        actorUid: profile?.uid || "STAFF",
        target: targetName,
        targetUid: targetId,
        details,
        timestamp: new Date().toISOString(),
      });
    } catch (e) {
      console.error("Failed to write audit log:", e);
    }
  };

  // System actions
  const handleUpdateSystemSettings = async (updates: any) => {
    await setDoc(doc(db, "settings", "global"), updates, { merge: true });
    await logAudit(
      "system_settings_updated",
      "Global Settings",
      "global",
      `Updated global properties: ${JSON.stringify(updates)}`,
    );
  };

  const handleSendAnnouncement = async () => {
    if (!announcement.trim()) return;
    const titleVal =
      announcementTitle.trim() ||
      (language === "pt" ? "🌍 ANÚNCIO" : "🌍 ANNOUNCEMENT");
    const authorVal =
      announcementAuthor.trim() || profile?.displayName || "System";
    const docRef = await addDoc(collection(db, "threads"), {
      title: filterBadWords(titleVal),
      content: filterBadWords(announcement.trim()),
      author: authorVal,
      authorId: profile?.uid || "SYSTEM",
      isPinned: true,
      isLocked: true,
      category: "announcements",
      createdAt: new Date().toISOString(),
    });
    await logAudit(
      "global_announcement_published",
      "Announcements Forum",
      docRef.id,
      `Announcement text: "${announcement.trim().substring(0, 60)}..."`,
    );
    setAnnouncement("");
    setAnnouncementTitle("");
    setAnnouncementAuthor("");
    alert(
      language === "pt"
        ? "Anúncio global publicado com sucesso!"
        : "Global announcement published successfully!",
    );
  };

  // Warn mechanics
  const handleWarnSubmit = async () => {
    if (!showWarnModal || !warnReason.trim()) return;
    const targetUser = showWarnModal;
    const newWarn = {
      id: Math.random().toString(36).substring(2, 9),
      reason: warnReason.trim(),
      date: new Date().toISOString(),
      issuedBy: profile?.displayName || "Staff",
      acknowledged: false,
    };

    const userRef = doc(db, "users", targetUser.uid);
    await updateDoc(userRef, {
      warnings: arrayUnion(newWarn),
    });
    await logAudit(
      "warn_issued",
      targetUser.displayName,
      targetUser.uid,
      `Official warning: "${warnReason.trim()}"`,
    );
    setWarnReason("");
    setShowWarnModal(null);
    alert(
      language === "pt"
        ? `Aviso oficial emitido com sucesso para ${targetUser.displayName}.`
        : `Official warning issued successfully to ${targetUser.displayName}.`,
    );
  };

  // Dev Promotion Request
  const handleRequestPromotion = async (targetUser: UserProfile) => {
    await updateDoc(doc(db, "users", targetUser.uid), {
      pendingRolePromotion: "mod",
      promotionBy: profile?.displayName || "Developer",
    });
    await logAudit(
      "promotion_requested",
      targetUser.displayName,
      targetUser.uid,
      `Requested moderator promotion`,
    );
    alert(
      language === "pt"
        ? `Promoção solicitada para ${targetUser.displayName}. Sujeito a aprovação do Criador/Owner.`
        : `Promotion requested for ${targetUser.displayName}. Subject to Criador/Owner confirmation.`,
    );
  };

  // Instant Role Elevation (CO)
  const handleAssignRole = async (
    targetUser: UserProfile,
    newRole: "mod" | "dev" | "co" | null,
  ) => {
    await updateDoc(doc(db, "users", targetUser.uid), {
      role: newRole || null,
      isAdmin: newRole === "co",
    });
    await logAudit(
      "role_changed",
      targetUser.displayName,
      targetUser.uid,
      `Role set directly to: ${newRole || "Normal user"}`,
    );
    alert(
      language === "pt"
        ? `Cargo de ${targetUser.displayName} atualizado para ${newRole || "Normal user"}.`
        : `Updated ${targetUser.displayName} role to ${newRole || "Normal user"}.`,
    );
  };

  // Confirm Promotion (CO)
  const handleApprovePromotion = async (
    targetUser: UserProfile,
    approved: boolean,
  ) => {
    if (approved) {
      await updateDoc(doc(db, "users", targetUser.uid), {
        role: "mod",
        pendingRolePromotion: null,
        promotionBy: null,
      });
      await logAudit(
        "promotion_approved",
        targetUser.displayName,
        targetUser.uid,
        `Approved Moderator role promotion`,
      );
      alert(
        language === "pt"
          ? `Cargo de Moderador aprovado para ${targetUser.displayName}!`
          : `Approved Moderator role for ${targetUser.displayName}!`,
      );
    } else {
      await updateDoc(doc(db, "users", targetUser.uid), {
        pendingRolePromotion: null,
        promotionBy: null,
      });
      await logAudit(
        "promotion_rejected",
        targetUser.displayName,
        targetUser.uid,
        `Rejected promotion request`,
      );
      alert(
        language === "pt"
          ? `Promoção de ${targetUser.displayName} rejeitada.`
          : `Rejected promotion for ${targetUser.displayName}.`,
      );
    }
  };

  // Ban Mechanics
  const handleBanSubmit = async () => {
    if (!showBanModal || !banReason.trim()) return;
    const targetUser = showBanModal;

    let bannedUntilStr = "";
    if (banDuration === "permanent") {
      if (adminRole !== "co") {
        alert(
          language === "pt"
            ? "Apenas Criadores/Owners podem aplicar banimentos permanentes."
            : "Only Criadores/Owners can issue permanent bans.",
        );
        return;
      }
      bannedUntilStr = "permanent";
    } else {
      const days = parseInt(banDuration);
      if (adminRole === "dev" && days > 3) {
        alert(
          language === "pt"
            ? "Desenvolvedores só podem banir por até 3 dias."
            : "Developers can only issue bans for up to 3 days.",
        );
        return;
      }
      bannedUntilStr = new Date(
        Date.now() + 1000 * 60 * 60 * 24 * days,
      ).toISOString();
    }

    const isPerm = banDuration === "permanent";
    const updatePayload: any = {
      banReason: banReason.trim(),
      bannedUntil: bannedUntilStr,
    };
    if (isPerm) {
      updatePayload.displayName = "[Conteudo deletado]";
      updatePayload.avatar = DEFAULT_AVATAR;
    }

    await updateDoc(doc(db, "users", targetUser.uid), updatePayload);

    await logAudit(
      "ban_issued",
      targetUser.displayName,
      targetUser.uid,
      `Duration: ${banDuration} | Reason: ${banReason.trim()}`,
    );

    setBanReason("");
    setBanDuration("1");
    setShowBanModal(null);
    alert(
      language === "pt"
        ? `Usuário ${targetUser.displayName} banido com sucesso.`
        : `Success: Banned ${targetUser.displayName} successfully.`,
    );
  };

  // Revoke Ban
  const handleRevokeBan = async (targetUser: UserProfile) => {
    await updateDoc(doc(db, "users", targetUser.uid), {
      banReason: null,
      bannedUntil: null,
    });
    await logAudit(
      "ban_revoked",
      targetUser.displayName,
      targetUser.uid,
      `Revoked user ban`,
    );
    alert(
      language === "pt"
        ? `Banimento revogado para ${targetUser.displayName}!`
        : `Ban revoked successfully for ${targetUser.displayName}!`,
    );
  };

  // Revoke/Remove Warning
  const handleRevokeWarning = async (
    targetUser: UserProfile,
    warningId: string,
  ) => {
    if (!profile) return;
    try {
      const updatedWarnings = (targetUser.warnings || []).filter(
        (w: any) => w.id !== warningId,
      );
      await updateDoc(doc(db, "users", targetUser.uid), {
        warnings: updatedWarnings,
      });
      await logAudit(
        "warn_revoked",
        targetUser.displayName,
        targetUser.uid,
        `Revoked warning: ID ${warningId}`,
      );
      alert(
        language === "pt"
          ? `Aviso revogado/removido com sucesso para ${targetUser.displayName}!`
          : `Warning removed/revoked successfully for ${targetUser.displayName}!`,
      );
    } catch (err: any) {
      alert("Failed to remove warning: " + err.message);
    }
  };

  // Parts Currency Mechanics
  const handleGivePartsSubmit = async () => {
    if (!givePartsUser) return;
    const amt = parseInt(givePartsAmount);
    if (isNaN(amt) || amt <= 0) return;

    await updateDoc(doc(db, "users", givePartsUser.uid), {
      parts: (givePartsUser.parts || 0) + amt,
    });

    await logAudit(
      "parts_adjusted",
      givePartsUser.displayName,
      givePartsUser.uid,
      `Added P$ ${amt} to balance`,
    );

    setGivePartsAmount("100");
    setGivePartsUser(null);
    alert(
      language === "pt"
        ? `Enviado P$ ${amt} com sucesso para ${givePartsUser.displayName}!`
        : `Gave ${amt} parts successfully to ${givePartsUser.displayName}!`,
    );
  };

  // Advanced Tools Handlers
  const handleAdvBan = async () => {
    if (!advBanId.trim()) return;
    const targetUser = users.find(
      (u) =>
        u.sequentialId?.toString() === advBanId.trim() ||
        u.uid === advBanId.trim() ||
        u.displayName.toLowerCase() === advBanId.trim().toLowerCase(),
    );
    if (!targetUser) return alert("User not found by ID or Username");
    if (
      targetUser.isAdmin ||
      targetUser.role === "co" ||
      targetUser.role === "dev"
    )
      return alert("Cannot ban staff");

    if (advBanDuration === "warning") {
      await handleAddWarning(targetUser, advBanReason || "Warning issued by administration.");
      setAdvBanId("");
      setAdvBanReason("");
      return;
    }

    const isPerm = advBanDuration === "permanent";
    const durationNum = isPerm ? "permanent" : parseInt(advBanDuration);
    let bannedUntilStr = "";
    if (isPerm) {
      bannedUntilStr = "permanent";
    } else {
      bannedUntilStr = new Date(
        Date.now() + 1000 * 60 * 60 * 24 * (durationNum as number),
      ).toISOString();
    }

    const updatePayload: any = {
      banReason: advBanReason || "Administrative decision.",
      bannedUntil: bannedUntilStr,
    };
    if (isPerm) {
      updatePayload.displayName = "[Conteudo deletado]";
      updatePayload.avatar = DEFAULT_AVATAR;
    }

    await updateDoc(doc(db, "users", targetUser.uid), updatePayload);

    await logAudit(
      "ban_user_adv",
      targetUser.displayName,
      targetUser.uid,
      `Duration: ${advBanDuration} days, Reason: ${advBanReason}`,
    );
    alert(isPt ? "Ação executada com sucesso!" : "Action executed successfully!");
    setAdvBanId("");
    setAdvBanReason("");
  };

  const handleAddWarning = async (targetUser: UserProfile, reason: string) => {
    const newWarn = {
      id: Math.random().toString(36).substring(2, 9),
      reason: reason.trim(),
      date: new Date().toISOString(),
      issuedBy: profile?.displayName || "Staff",
      acknowledged: false,
    };
    const userRef = doc(db, "users", targetUser.uid);
    await updateDoc(userRef, {
      warnings: arrayUnion(newWarn),
    });
    setSelectedUser((prev) =>
      prev && prev.uid === targetUser.uid
        ? {
            ...prev,
            warnings: [...(prev.warnings || []), newWarn],
          }
        : prev,
    );
    await logAudit(
      "warn_issued",
      targetUser.displayName,
      targetUser.uid,
      `Official warning: "${reason.trim()}"`,
    );
    alert(
      language === "pt"
        ? `Aviso emitido com sucesso para ${targetUser.displayName}!`
        : `Warning issued successfully to ${targetUser.displayName}!`,
    );
  };

  const handleApplyBan = async (
    targetUser: UserProfile,
    duration: string,
    reason: string,
  ) => {
    if (
      targetUser.isAdmin ||
      targetUser.role === "co" ||
      targetUser.role === "dev"
    ) {
      return alert("Cannot restrict administrative staff members.");
    }
    let bannedUntilStr = "";
    if (duration === "permanent") {
      bannedUntilStr = "permanent";
    } else {
      const days = parseInt(duration);
      bannedUntilStr = new Date(
        Date.now() + 1000 * 60 * 60 * 24 * days,
      ).toISOString();
    }
    const isPerm = duration === "permanent";
    const userRef = doc(db, "users", targetUser.uid);
    const updatePayload: any = {
      banReason: reason.trim() || "Administrative decision.",
      bannedUntil: bannedUntilStr,
    };
    if (isPerm) {
      updatePayload.displayName = "[Conteudo deletado]";
      updatePayload.avatar = DEFAULT_AVATAR;
    }

    await updateDoc(userRef, updatePayload);

    setSelectedUser((prev) =>
      prev && prev.uid === targetUser.uid
        ? {
            ...prev,
            banReason: reason.trim() || "Administrative decision.",
            bannedUntil: bannedUntilStr,
            ...(isPerm
              ? {
                  displayName: "[Conteudo deletado]",
                  avatar: DEFAULT_AVATAR,
                }
              : {}),
          }
        : prev,
    );
    await logAudit(
      "ban_issued",
      targetUser.displayName,
      targetUser.uid,
      `Duration: ${duration} | Reason: ${reason}`,
    );
    alert(
      language === "pt"
        ? `Usuário banido com sucesso.`
        : `User restricted successfully.`,
    );
  };

  const handleAdvForceName = async () => {
    if (!advForceNameId.trim() || !advForceNameVal.trim()) return;
    const targetUser = users.find(
      (u) =>
        u.sequentialId?.toString() === advForceNameId.trim() ||
        u.uid === advForceNameId.trim() ||
        u.displayName.toLowerCase() === advForceNameId.trim().toLowerCase(),
    );
    if (!targetUser) return alert("User not found");

    await updateDoc(doc(db, "users", targetUser.uid), {
      displayName: advForceNameVal.trim(),
      username: deleteField(),
    });
    await logAudit(
      "force_name_change",
      targetUser.displayName,
      targetUser.uid,
      `Changed to ${advForceNameVal}`,
    );
    alert("Username forced change completely.");
    setAdvForceNameId("");
    setAdvForceNameVal("");
  };

  const handleAdvChangePrice = async () => {
    if (!advPriceAssetId.trim() || !advPriceVal.trim()) return;
    const priceInt = parseInt(advPriceVal);
    if (isNaN(priceInt)) return;

    const targetAsset = assets.find(
      (a) =>
        a.sequentialId?.toString() === advPriceAssetId.trim() ||
        a.id === advPriceAssetId.trim(),
    );
    if (!targetAsset || !targetAsset.id) return alert("Asset not found");

    await updateDoc(doc(db, "assets", targetAsset.id), {
      price: priceInt,
    });
    await logAudit(
      "change_asset_price",
      `Asset ID: ${targetAsset.sequentialId || targetAsset.id}`,
      targetAsset.id,
      `New price: ${priceInt}`,
    );
    alert("Asset price updated successfully.");
    setAdvPriceAssetId("");
    setAdvPriceVal("");
  };

  const handleAdvGiveItem = async () => {
    if (!advGiveAssetUserId.trim() || !advGiveAssetId.trim()) return;
    const targetUser = users.find(
      (u) =>
        u.sequentialId?.toString() === advGiveAssetUserId.trim() ||
        u.uid === advGiveAssetUserId.trim() ||
        u.displayName.toLowerCase() === advGiveAssetUserId.trim().toLowerCase(),
    );
    if (!targetUser) return alert("User not found");

    const targetAsset = assets.find(
      (a) =>
        a.sequentialId?.toString() === advGiveAssetId.trim() ||
        a.id === advGiveAssetId.trim(),
    );
    if (!targetAsset || !targetAsset.id) return alert("Asset not found");

    await updateDoc(doc(db, "users", targetUser.uid), {
      inventory: arrayUnion(targetAsset.id),
    });
    await logAudit(
      "give_item",
      targetUser.displayName,
      targetUser.uid,
      `Gave asset ID: ${targetAsset.sequentialId || targetAsset.id}`,
    );
    alert("Item successfully given to user.");
    setAdvGiveAssetUserId("");
    setAdvGiveAssetId("");
  };

  const handleBanCatalogAsset = async () => {
    if (!bannedAssetId.trim()) return;
    const cleanId = bannedAssetId.trim();
    const targetAsset = assets.find(
      (a) =>
        a.id === cleanId ||
        a.sequentialId?.toString() === cleanId
    );
    if (!targetAsset || !targetAsset.id) {
      return alert(isPt ? "Item não encontrado no catálogo!" : "Asset not found in the catalog!");
    }

    const assetRef = doc(db, "assets", targetAsset.id);
    await updateDoc(assetRef, {
      name: "[Conteudo deletado]",
      imageUrl: "https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png",
      isOffSale: true,
      hideIfOffSaleAndNotOwned: true,
      price: 0,
      isModerated: true,
    });

    await logAudit(
      "asset_banned",
      targetAsset.name,
      targetAsset.id,
      `Banned asset, renamed to [Conteudo deletado], took off-sale & hid.`
    );

    alert(
      isPt
        ? "Item banido e deletado com sucesso!"
        : "Catalog item successfully banned and deleted!"
    );
    setBannedAssetId("");
  };

  const handleBanGameMap = async () => {
    if (!bannedMapId.trim()) return;
    const cleanId = bannedMapId.trim();
    const targetGame = games.find(
      (g) =>
        g.id === cleanId ||
        g.sequentialId?.toString() === cleanId
    );
    if (!targetGame || !targetGame.id) {
      return alert(isPt ? "Mapa não encontrado!" : "Map not found!");
    }

    const gameRef = doc(db, "games", targetGame.id);
    await updateDoc(gameRef, {
      title: "[Conteudo deletado]",
      description: "[Conteudo deletado]",
      thumbnail: "https://res.cloudinary.com/dpa0gyvup/image/upload/v1780000087/exampleunkown_q1ne2w.png",
      isModerated: true,
      mapData: [],
    });

    await logAudit(
      "game_banned",
      targetGame.title,
      targetGame.id,
      `Banned map, renamed to [Conteudo deletado] and reset blocks.`
    );

    alert(
      isPt
        ? "Mapa banido e zerado com sucesso!"
        : "Map successfully banned and cleared!"
    );
    setBannedMapId("");
  };

  const handleFixImageLibrary = async () => {
    const confirmMsg = isPt ? "Tem certeza? Isso vai reordenar todos os itens da biblioteca de imagens." : "Are you sure? This will reorder all image library items.";
    const confirmFn = (window as any).customConfirm;
    const confirmed = confirmFn ? await confirmFn(confirmMsg) : false;
    if (!confirmed) return;

    setIsFixingLibrary(true);
    console.log("Starting fixImageLibrary...");
    try {
      const q = query(collection(db, "uploaded_assets"), orderBy("createdAt", "asc"));
      const snap = await getDocs(q);
      console.log(`Found ${snap.docs.length} assets to reorder.`);

      if (snap.docs.length === 0) {
        alert("No assets found to reorder.");
        return;
      }

      const batch = writeBatch(db);
      let count = 0;

      for (const docSnapshot of snap.docs) {
        count++;
        batch.update(docSnapshot.ref, { sequentialId: count });
      }

      batch.update(doc(db, "counters", "uploaded_assets"), { count: count });
      console.log(`Committing batch with ${count} updates...`);

      await batch.commit();
      console.log("Batch committed successfully.");
      alert(isPt ? "Biblioteca de imagens corrigida com sucesso!" : "Image library fixed successfully!");
    } catch (err: any) {
      console.error("Error in handleFixImageLibrary:", err);
      alert((isPt ? "Erro ao corrigir biblioteca: " : "Error fixing library: ") + err.message);
    } finally {
      setIsFixingLibrary(false);
    }
  };

  // ----------------------------------------------------
  // BRICKLA ADMIN ACTIONS
  // ----------------------------------------------------

  const handleCreateOfficialAsset = async () => {
    if (!newItemName.trim() || !newItemImgUrl.trim()) {
      alert(
        isPt
          ? "Por favor preencha nome e imagem do item!"
          : "Please fill name and image URL fields!",
      );
      return;
    }
    const priceVal = parseInt(newItemPrice);
    if (isNaN(priceVal) || priceVal < 0) {
      alert(isPt ? "Preço inválido!" : "Invalid price!");
      return;
    }

    try {
      const assetDocRef = await addDoc(collection(db, "assets"), {
        name: newItemName.trim(),
        type: newItemType,
        price: priceVal,
        description: newItemDesc.trim() || "Item Oficial do Catálogo",
        imageUrl: newItemImgUrl.trim(),
        creator: "SYSTEM",
        creatorId: "SYSTEM",
        sales: 0,
        createdAt: new Date().toISOString(),
        isModerated: false,
        moderationStatus: "approved",
      });

      await logAudit(
        "asset_created",
        newItemName.trim(),
        assetDocRef.id,
        `Created official catalogue item (${newItemType}) priced at P$ ${newItemPrice}`,
      );

      setNewItemName("");
      setNewItemDesc("");
      setNewItemImgUrl("");
      alert(
        isPt
          ? "Item adicionado ao catálogo oficial com sucesso!"
          : "Asset successfully uploaded to official catalog!",
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleKickUser = async (targetUser: UserProfile) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        status: "offline",
        lastActive: Date.now() - 1000 * 60 * 10, // push timestamp back
      });
      await logAudit(
        "kick_user",
        targetUser.displayName,
        targetUser.uid,
        "Kicked/Disconnected from active sessions.",
      );

      // Update selected profile state if active
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev ? { ...prev, status: "offline" } : null,
        );
      }
      alert(
        isPt
          ? `Usuário ${targetUser.displayName} foi desplugado e expulso do servidor!`
          : `${targetUser.displayName} kicked from active sessions successfully!`,
      );
    } catch (err: any) {
      alert("Error kicking user: " + err.message);
    }
  };

  const handleToggleMute = async (
    targetUser: UserProfile,
    blockChat: boolean,
  ) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        isMuted: blockChat,
      });
      await logAudit(
        blockChat ? "mute_issued" : "mute_revoked",
        targetUser.displayName,
        targetUser.uid,
        blockChat
          ? "Chat privileges suspended completely."
          : "Chat permissions restored successfully.",
      );

      // Force update matching lists
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev ? ({ ...prev, isMuted: blockChat } as any) : null,
        );
      }
      alert(
        isPt
          ? `Status de chat alterado para ${blockChat ? "Silenciado" : "Falante"}!`
          : `Chat status toggled to ${blockChat ? "Muted" : "Unmuted"}!`,
      );
    } catch (err: any) {
      alert("Error muting: " + err.message);
    }
  };

  const handleToggleShadowban = async (
    targetUser: UserProfile,
    activate: boolean,
  ) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        isShadowbanned: activate,
      });
      await logAudit(
        activate ? "shadowban_issued" : "shadowban_removed",
        targetUser.displayName,
        targetUser.uid,
        activate
          ? "Placed under silent shadowban. Message routing disabled for peers."
          : "Removed from shadowban restrictions.",
      );
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev ? ({ ...prev, isShadowbanned: activate } as any) : null,
        );
      }
      alert(
        isPt
          ? `Shadowban ${activate ? "aplicado de fininho" : "removido"}!`
          : `Shadowban ${activate ? "applied silently" : "removed"}!`,
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleToggleHardwareBan = async (
    targetUser: UserProfile,
    activate: boolean,
  ) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        isHwidBanned: activate,
        bannedUntil: activate ? "permanent" : null,
        banReason: activate ? "Hardware (HWID) security lock." : null,
      });
      await logAudit(
        activate ? "hwid_ban_issued" : "hwid_ban_removed",
        targetUser.displayName,
        targetUser.uid,
        activate
          ? "Issued restriction on physical device ID signature key."
          : "Removed restrictions on hardware level.",
      );
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev
            ? ({
                ...prev,
                isHwidBanned: activate,
                bannedUntil: activate ? "permanent" : null,
              } as any)
            : null,
        );
      }
      alert(
        isPt
          ? `Ban por Hardware ${activate ? "APLICADO" : "revogado"}!`
          : `Hardware ID restrictions ${activate ? "APPLIED" : "withdrawn"}!`,
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleToggleIpBan = async (
    targetUser: UserProfile,
    activate: boolean,
  ) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        isIpBanned: activate,
        bannedUntil: activate ? "permanent" : null,
        banReason: activate ? "IP configuration security lock." : null,
      });
      await logAudit(
        activate ? "ip_ban_issued" : "ip_ban_removed",
        targetUser.displayName,
        targetUser.uid,
        activate
          ? "Address mask restricted. Access denied globally."
          : "IP address mask restrictions removed.",
      );
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev
            ? ({
                ...prev,
                isIpBanned: activate,
                bannedUntil: activate ? "permanent" : null,
              } as any)
            : null,
        );
      }
      alert(
        isPt
          ? `Banimento por IP ${activate ? "APLICADO" : "revogado"}!`
          : `IP range ban ${activate ? "APPLIED" : "withdrawn"}!`,
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleResetAvatar = async (targetUser: UserProfile) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        avatar: {
          headColor: "#e0e0e0",
          torsoColor: "#1b75bc",
          leftArmColor: "#e0e0e0",
          rightArmColor: "#e0e0e0",
          legsColor: "#e0e0e0",
          leftLegColor: "#e0e0e0",
          rightLegColor: "#e0e0e0",
          hat: "none",
          face: "none",
        },
      });
      await logAudit(
        "avatar_reset",
        targetUser.displayName,
        targetUser.uid,
        "Reset avatar colors and hats to default slate template.",
      );

      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev
            ? {
                ...prev,
                avatar: {
                  headColor: "#e0e0e0",
                  torsoColor: "#1b75bc",
                  legsColor: "#e0e0e0",
                  leftArmColor: "#e0e0e0",
                  rightArmColor: "#e0e0e0",
                  leftLegColor: "#e0e0e0",
                  rightLegColor: "#e0e0e0",
                  hat: "none",
                  face: "none",
                },
              }
            : null,
        );
      }
      alert(
        isPt
          ? `Avatar de ${targetUser.displayName} restaurado para cores padrões de fábrica!`
          : `Successfully reset avatar colors & parts for ${targetUser.displayName}!`,
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleToggleWhitelist = async (
    targetUser: UserProfile,
    enable: boolean,
  ) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        isWhitelisted: enable,
      });
      await logAudit(
        enable ? "whitelist_granted" : "whitelist_revoked",
        targetUser.displayName,
        targetUser.uid,
        enable
          ? "Granted system beta priority bypass."
          : "Withdrew priority whitelist.",
      );
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev ? ({ ...prev, isWhitelisted: enable } as any) : null,
        );
      }
      alert(
        isPt
          ? `Whitelist ${enable ? "concedida" : "removida"}!`
          : `Whitelist ${enable ? "granted" : "removed"}!`,
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleSaveInternalNotes = async (targetUser: UserProfile) => {
    try {
      await updateDoc(doc(db, "users", targetUser.uid), {
        internalNotes: internalNote.trim(),
      });
      await logAudit(
        "mod_note_saved",
        targetUser.displayName,
        targetUser.uid,
        `Saved note digest: "${internalNote.trim().substring(0, 40)}..."`,
      );
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev
            ? ({ ...prev, internalNotes: internalNote.trim() } as any)
            : null,
        );
      }
      alert(
        isPt
          ? "Nota de moderação interna persistida com sucesso!"
          : "Internal moderation note updated successfully!",
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handlePullInventoryItem = async (
    targetUser: UserProfile,
    itemToRemoveId: string,
  ) => {
    try {
      const filteredInventory = (targetUser.inventory || []).filter(
        (i) => i !== itemToRemoveId,
      );
      await updateDoc(doc(db, "users", targetUser.uid), {
        inventory: filteredInventory,
      });
      await logAudit(
        "inventory_item_revoked",
        targetUser.displayName,
        targetUser.uid,
        `Revoked item ID: ${itemToRemoveId}`,
      );
      if (selectedUser?.uid === targetUser.uid) {
        setSelectedUser((prev) =>
          prev ? { ...prev, inventory: filteredInventory } : null,
        );
      }
      alert(
        isPt
          ? "Item revogado e removido do inventário!"
          : "Asset successfully revoked from user inventory!",
      );
    } catch (err: any) {
      alert("Error: " + err.message);
    }
  };

  const handleRunRCON = async () => {
    if (!rconCmd.trim()) return;
    const cleanCmd = rconCmd.trim();
    let responseText = `[RCON @ ${new Date().toLocaleTimeString()}] ${cleanCmd}\n`;
    const tokens = cleanCmd.split(" ");
    const commandName = tokens[0].toLowerCase();

    if (commandName === "/clear") {
      setRconLogs([]);
      setRconCmd("");
      return;
    }

    try {
      if (commandName === "/giftall") {
        const amount = parseInt(tokens[1]);
        if (isNaN(amount) || amount <= 0) {
          responseText += `❌ Erro: insira um valor válido. Ex: /giftall 250`;
        } else {
          // Bulk update all loaded users inside the list to keep database sync
          for (const u of users) {
            await updateDoc(doc(db, "users", u.uid), {
              parts: (u.parts || 0) + amount,
            });
          }
          await logAudit(
            "rcon_giftall",
            "Global System",
            "all",
            `Gifted P$ ${amount} to everyone online.`,
          );
          responseText += `✅ Sucesso: Enviado P$ ${amount} para todos os ${users.length} usuários registrados!`;
        }
      } else if (commandName === "/announce") {
        const msgText = tokens.slice(1).join(" ");
        if (!msgText) {
          responseText += `❌ Erro: digite a mensagem. Ex: /announce Double XP activo!`;
        } else {
          await setDoc(
            doc(db, "settings", "global"),
            {
              globalTicker: msgText,
            },
            { merge: true },
          );
          await logAudit(
            "rcon_announce",
            "Global System",
            "ticker",
            `Announcement: ${msgText}`,
          );
          responseText += `✅ Sucesso: Ticker de alerta global publicado!`;
        }
      } else if (commandName === "/maintenance") {
        const state = tokens[1]?.toLowerCase() === "true";
        await setDoc(
          doc(db, "settings", "global"),
          {
            maintenanceMode: state,
          },
          { merge: true },
        );
        await logAudit(
          "rcon_maintenance",
          "Global System",
          "settings",
          `Maintenance set to ${state}`,
        );
        responseText += `✅ Sucesso: Modo de manutenção configurado como: ${state ? "ATIVADO" : "DESATIVADO"}`;
      } else if (commandName === "/event") {
        const eventTitle = tokens.slice(1).join(" ");
        if (!eventTitle) {
          responseText += `❌ Erro: Nome do evento em falta. Ex: /event Halloween2026`;
        } else {
          await logAudit(
            "rcon_simulate_event",
            "Game Servers",
            "event",
            `Launched global Virtual event: ${eventTitle}`,
          );
          responseText += `🚀 [EVENTO DISPARADO] Servidores informados do evento: "${eventTitle}". Drops ativos!`;
        }
      } else if (commandName === "/kick") {
        const targetSearchText = tokens[1];
        const player = users.find(
          (u) =>
            u.sequentialId?.toString() === targetSearchText ||
            u.uid === targetSearchText ||
            u.displayName.toLowerCase() === targetSearchText?.toLowerCase(),
        );
        if (!player) {
          responseText += `❌ Erro: Usuário ou ID "${targetSearchText}" não encontrado.`;
        } else {
          await updateDoc(doc(db, "users", player.uid), {
            status: "offline",
          });
          await logAudit(
            "rcon_kick",
            player.displayName,
            player.uid,
            "Kicked from server console RCON.",
          );
          responseText += `✅ Sucesso: ${player.displayName} chutado do jogo.`;
        }
      } else {
        responseText += `❌ Comando RCON ignorado ou inexistente. Digite outro comando padrão.`;
      }
    } catch (e: any) {
      responseText += `❌ Falha na transação RCON: ${e.message}`;
    }

    setRconLogs((prev) => [...prev, responseText]);
    setRconCmd("");
  };

  const handleAddForbiddenWord = () => {
    if (!wordToAdd.trim()) return;
    const cleanWord = wordToAdd.trim().toLowerCase();
    if (forbiddenWords.includes(cleanWord)) {
      alert("Word already blacklisted");
      return;
    }
    setForbiddenWords((prev) => [...prev, cleanWord]);
    setWordToAdd("");
  };

  const handleRemoveForbiddenWord = (word: string) => {
    setForbiddenWords((prev) => prev.filter((w) => w !== word));
  };

  // Soft deletion moderation (Mod & Dev)
  const handleSoftDelete = async (type: "game" | "asset", id: string) => {
    const confirmation = await (window as any).customConfirm(
      language === "pt"
        ? "Tem certeza de que deseja ocultar provisoriamente este item e enviá-lo para a fila de aprovação do Criador/Owner?"
        : "Are you sure you want to soft-delete this item and submit it to the Criador/Owner approval moderation queue?",
    );
    if (!confirmation) return;

    if (type === "game") {
      await updateDoc(doc(db, "games", id), {
        isModerated: true,
        moderationStatus: "pending_co_approval",
        moderatedBy: profile?.displayName || "Mod/Dev",
      });
    } else {
      await updateDoc(doc(db, "assets", id), {
        isModerated: true,
        moderationStatus: "pending_co_approval",
        moderatedBy: profile?.displayName || "Mod/Dev",
      });
    }

    await logAudit(
      `soft_delete_${type}`,
      `Item ID: ${id}`,
      id,
      `Hidden from public catalog/listings`,
    );

    alert(
      language === "pt"
        ? "Item ocultado com sucesso. Aguardando aprovação do Criador/Owner."
        : "Item hidden successfully from public. Awaiting Criador/Owner confirmation to delete permanently.",
    );
  };

  // CO Confirmation (CO only)
  const handleCOModerationConcl = async (
    type: "game" | "asset",
    id: string,
    approveDelete: boolean,
  ) => {
    if (approveDelete) {
      if (
        await (window as any).customConfirm(
          language === "pt"
            ? "CONFIRMAÇÃO: Deletar este item para sempre do sistema?"
            : "CONFIRMATION: Go ahead and delete this item FOREVER from the system?",
        )
      ) {
        await deleteDoc(doc(db, type === "game" ? "games" : "assets", id));
        await logAudit(
          `hard_delete_${type}`,
          `Item ID: ${id}`,
          id,
          `Permanently deleted ${type} item`,
        );
        alert(
          language === "pt"
            ? "Excluído permanentemente."
            : "Deleted permanently.",
        );
      }
    } else {
      await updateDoc(doc(db, type === "game" ? "games" : "assets", id), {
        isModerated: null,
        isApproved: true,
        moderationStatus: "approved",
        moderatedBy: null,
      });
      await logAudit(
        `restore_${type}`,
        `Item ID: ${id}`,
        id,
        `Restored ${type} item to public listings`,
      );
      alert(
        language === "pt"
          ? "Item restaurado com sucesso."
          : "Item restored to public successfully.",
      );
    }
  };

  // JSON direct Database Edit saving (CO only)
  const handleSaveDocToFirestore = async () => {
    if (!editingDocId) return;
    try {
      const parsedObj = JSON.parse(editingDocJson);
      // Ensure id stays consistent or clean
      delete parsedObj.id;
      await setDoc(doc(db, selectedCollection, editingDocId), parsedObj);
      await logAudit(
        "database_modified",
        `Collection: ${selectedCollection}`,
        editingDocId,
        `Direct document modification in Firestore`,
      );
      setEditingDocId(null);
      alert(
        language === "pt"
          ? "Documento salvo com sucesso no Firestore!"
          : "Document written successfully to Firestore database!",
      );
    } catch (e: any) {
      alert("Invalid JSON format or parse error: " + e.message);
    }
  };

  // Filters
  const filteredUsers = users.filter(
    (u) =>
      u.displayName.toLowerCase().includes(userSearch.toLowerCase()) ||
      u.sequentialId?.toString() === userSearch.trim(),
  );

  const pendingPromotions = users.filter(
    (u) => u.pendingRolePromotion === "mod",
  );
  const moderatedGames = games.filter((g) => (g as any).isModerated);
  const moderatedAssets = assets.filter((a) => (a as any).isModerated);

  const getRoleLabel = (u: UserProfile) => {
    const role = u.role || (u.isAdmin ? "co" : null);
    if (role === "co")
      return (
        <span className="bg-red-100 text-red-700 px-1.5 py-0.5 text-[9px] rounded font-black border border-red-300">
          Own
        </span>
      );
    if (role === "dev")
      return (
        <span className="bg-blue-100 text-blue-700 px-1.5 py-0.5 text-[9px] rounded font-black border border-blue-300">
          {language === "pt" ? "Desenvolvedor" : "Developer"}
        </span>
      );
    if (role === "mod")
      return (
        <span className="bg-green-100 text-green-700 px-1.5 py-0.5 text-[9px] rounded font-black border border-green-300">
          {language === "pt" ? "Moderador" : "Moderator"}
        </span>
      );
    return (
      <span className="text-gray-400 font-semibold text-[9px]">
        {language === "pt" ? "Usuário Normal" : "Normal User"}
      </span>
    );
  };

  const isPt = language === "pt";

  const adminT = {
    title: isPt ? "Painel de Administração" : "Admin Control Panel",
    overview: isPt ? "Visão Geral" : "Overview",
    users: isPt ? "Usuários" : "Users",
    moderationQueue: isPt ? "Fila de Moderação" : "Moderation Queue",
    reports: isPt ? "Denúncias" : "Reports",
    dbEditor: isPt ? "Editor do Banco" : "Database Editor",
    serverControls: isPt ? "Controles do Servidor" : "Server Controls",
    auditLogs: isPt ? "Logs de Auditoria" : "Audit Logs",

    statsTitle: isPt ? "Estatísticas do Sistema" : "System Information Table",
    totUsers: isPt ? "Total de Usuários" : "Total Users Registered",
    totGames: isPt ? "Mapas / Jogos Ativos" : "Active Maps / Games",
    totAssets: isPt ? "Itens do Catálogo" : "Catalog Assets (Clothing)",
    totReports: isPt ? "Denúncias Ativas" : "Active Abuse Reports",

    publishAnn: isPt
      ? "Publicar Anúncio do Sistema"
      : "Publish System Announcement",
    annPlaceholder: isPt
      ? "Digite o texto do anúncio..."
      : "Enter an announcement text...",
    btnAnn: isPt
      ? "PUBLICAR NO FÓRUM DE ANÚNCIOS"
      : "SEND ANNOUNCEMENT TO ANNOUNCEMENTS FORUM",

    coQueueTitle: isPt
      ? "Aprovações Pendentes - Owner"
      : "Owner Approvals Queue - Staff Roles",
    coRestrictedDesc: isPt
      ? "Este painel é restrito para o Owner."
      : "This panel is restricted to the Owner.",
    coNoPendingProm: isPt
      ? "Nenhuma promoção de cargo pendente de validação."
      : "No staff role promotions are pending validation.",
    pendingPromActions: isPt
      ? "Ações de Promoção Pendentes:"
      : "Pending Promotion Actions:",
    btnApproveMod: isPt ? "Aprovar Mod" : "Approve Mod",
    btnReject: isPt ? "Rejeitar" : "Reject",
    byDev: isPt ? "por Dev" : "by Dev",

    searchAndModUsers: isPt
      ? "Pesquisar e Moderar Usuários"
      : "Search and Moderate Users",
    searchPlaceholder: isPt ? "Buscar usuário..." : "Search user...",
    colId: isPt ? "ID" : "ID",
    colUser: isPt ? "Registro do Usuário" : "User Record",
    colStatusRole: isPt ? "Status / Cargo" : "Status / Role",
    colParts: isPt ? "Moeda P$" : "P$ Parts",
    colActions: isPt ? "Ações Administrativas" : "Executive Actions",
    bannedUntil: isPt ? "🛑 Banido até" : "🛑 Banned until",
    permanent: isPt ? "PERMANENTE" : "PERMANENT",
    warnBtn: isPt ? "⚠️ Avisar!" : "⚠️ Warn!",
    promoteBtn: isPt ? "Promover Mod..." : "Promote Mod...",
    pendingLabel: isPt ? "Pendente..." : "Pending Approval...",
    normalUserLabel: isPt ? "Usuário Normal" : "Normal User",
    banBtn: isPt ? "Banir" : "Ban",
    unbanBtn: isPt ? "Desbanir" : "Unban",
  };

  return (
    <div
      id="Container"
      className="flex bg-[#f2f2f2] min-h-screen text-black select-none font-sans text-xs"
    >
      {/* Sidebar block */}
      <div
        id="sidebar"
        className="w-[196px] bg-[#fdfdfd] border-r border-[#ccc] min-h-screen select-none shrink-0 p-[11px] text-[11px] leading-[1.3] text-[#333] font-sans"
      >
        <div style={{ paddingLeft: "0px" }}>
          <div style={{ paddingRight: "0px", paddingTop: "0px" }}>
            <div className="logo_spacer mb-3" style={{ height: "40px" }}>
              <Link to="/" className="block">
                <img
                  width="106"
                  height="28"
                  src="/coisas/icone com texto png - Copia.png"
                  alt="BRICKLA"
                  className="object-contain"
                />
              </Link>
            </div>
            <div>
              <div className="space-y-0.5 text-gray-700 text-[11px] leading-[1.3]">
                <div>
                  <b>{reports.length}</b>{" "}
                  <span
                    className="text-blue-700 hover:underline cursor-pointer font-bold"
                    onClick={() => setActiveTab("reports")}
                  >
                    {isPt ? "denúncias de abuso" : "abuse reports"}
                  </span>
                  ,
                </div>
                <div>
                  <b>{assets.filter((a) => (a as any).isModerated).length}</b>{" "}
                  <span
                    className="text-blue-700 hover:underline cursor-pointer font-bold"
                    onClick={() => setActiveTab("moderation_queue")}
                  >
                    {isPt ? "imagens" : "images"}
                  </span>
                  ,
                </div>
                <div>
                  <b>{users.length}</b>{" "}
                  <span
                    className="text-blue-700 hover:underline cursor-pointer font-bold"
                    onClick={() => setActiveTab("users")}
                  >
                    {isPt ? "usuários" : "users"}
                  </span>
                </div>
              </div>
              <div className="mt-2 flex gap-2 font-bold text-[10px]">
                <Link
                  to="/"
                  className="text-blue-700 hover:underline cursor-pointer"
                >
                  {isPt ? "Página Inicial" : "Homepage"}
                </Link>
                <span>|</span>
                <span
                  onClick={() => setActiveTab("users")}
                  className="text-blue-700 hover:underline cursor-pointer"
                >
                  {isPt ? "BuscarUsuário" : "FindUser"}
                </span>
              </div>
              <hr className="my-2 border-dashed border-gray-300" />
              <div className="mt-3 flex flex-col gap-2 pr-1 text-blue-700 text-[9.5px] font-bold">
                <span
                  onClick={() =>
                    handleUpdateSystemSettings({
                      maintenanceMode: !globalSettings?.maintenanceMode,
                    })
                  }
                  className="hover:underline cursor-pointer flex items-center gap-1 text-red-600"
                >
                  ⚙️{" "}
                  {globalSettings?.maintenanceMode
                    ? isPt
                      ? "Desativar Manutenção"
                      : "Disable Maintenance"
                    : isPt
                      ? "Ativar Manutenção"
                      : "Enable Maintenance"}
                </span>
                <span
                  onClick={() =>
                    handleUpdateSystemSettings({
                      registrationEnabled: !globalSettings?.registrationEnabled,
                    })
                  }
                  className="hover:underline cursor-pointer flex items-center gap-1 text-blue-700"
                >
                  📝{" "}
                  {globalSettings?.registrationEnabled
                    ? isPt
                      ? "Bloquear Registro"
                      : "Disable Registration"
                    : isPt
                      ? "Permitir Registro"
                      : "Enable Registration"}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Real Connected Tree Navigator */}
        <div className="AdminNavigation mt-3 font-mono text-[10.5px] p-1 text-gray-700 select-none">
          <div
            style={{ border: "dotted 1px grey" }}
            className="p-2 bg-white space-y-2 max-h-[600px] overflow-y-auto"
          >
            <div className="space-y-1">
              <div
                onClick={() => setActiveTab("dashboard")}
                className={`cursor-pointer hover:text-blue-800 flex items-center gap-1 p-0.5 rounded ${activeTab === "dashboard" ? "bg-blue-50 font-bold text-blue-900 border border-blue-200" : ""}`}
              >
                <span>▪</span>{" "}
                <b>{isPt ? "Painel Geral" : "Admin Dashboard"}</b>
              </div>

              <div className="pl-2 border-l border-dashed border-gray-300 space-y-1.5 mt-1">
                {/* Configuration */}
                <div className="space-y-0.5">
                  <div className="text-gray-500 flex items-center gap-1 font-bold">
                    <span>▪</span>{" "}
                    <span>{isPt ? "Configuração" : "Configuration"}</span>
                  </div>
                  <div className="pl-3 space-y-1">
                    <div
                      onClick={() => setActiveTab("server_controls")}
                      className={`cursor-pointer hover:text-blue-800 p-0.5 rounded text-[10px] ${activeTab === "server_controls" ? "bg-amber-50 font-bold text-amber-900 border border-amber-200" : ""}`}
                    >
                      • {isPt ? "Controles e Ferramentas" : "Controls & Tools"}
                    </div>
                    <div
                      onClick={() => setActiveTab("site_banners")}
                      className={`cursor-pointer hover:text-blue-800 p-0.5 rounded text-[10px] ${activeTab === "site_banners" ? "bg-amber-50 font-bold text-amber-900 border border-amber-200" : ""}`}
                    >
                      • {isPt ? "Avisos" : "Notices"}
                    </div>
                  </div>
                </div>

                {/* Notifications & Logs */}
                <div
                  onClick={() => setActiveTab("audit_logs")}
                  className={`cursor-pointer hover:text-blue-800 flex items-center gap-1 p-0.5 rounded ${activeTab === "audit_logs" ? "bg-blue-50 font-bold text-blue-900 border border-blue-200" : ""}`}
                >
                  <span>▫</span>{" "}
                  <span>
                    {isPt ? "Logs de Auditoria" : "System Audit Logs"}
                  </span>
                </div>

                {/* People */}
                <div className="space-y-0.5">
                  <div className="text-gray-500 flex items-center gap-1 font-bold">
                    <span>▪</span> <span>{isPt ? "Pessoas" : "People"}</span>
                  </div>
                  <div className="pl-3 space-y-1">
                    <div
                      onClick={() => setActiveTab("users")}
                      className={`cursor-pointer hover:text-blue-800 p-0.5 rounded text-[10px] ${activeTab === "users" ? "bg-blue-50 font-bold text-blue-900 border border-blue-200" : ""}`}
                    >
                      • {isPt ? "Buscar / Admin Usuários" : "Find / User Admin"}
                    </div>
                  </div>
                </div>

                {/* Moderation */}
                <div className="space-y-0.5">
                  <div className="text-gray-500 flex items-center gap-1 font-bold">
                    <span>▪</span>{" "}
                    <span>{isPt ? "Moderação" : "Moderation"}</span>
                  </div>
                  <div className="pl-3 space-y-1">
                    <div
                      onClick={() => setActiveTab("moderation_queue")}
                      className={`cursor-pointer hover:text-blue-800 p-0.5 rounded text-[10px] ${activeTab === "moderation_queue" ? "bg-blue-50 font-bold text-blue-900 border border-blue-200" : ""}`}
                    >
                      • {isPt ? "Fila de Imagens" : "Image Queue"}
                    </div>
                    <div
                      onClick={() => setActiveTab("reports")}
                      className={`cursor-pointer hover:text-blue-800 p-0.5 rounded text-[10px] ${activeTab === "reports" ? "bg-blue-50 font-bold text-blue-900 border border-blue-200" : ""}`}
                    >
                      • {isPt ? "Fila de Denúncias" : "Abuse Queue"}
                    </div>
                  </div>
                </div>

                {/* Database */}
                {adminRole === "co" && (
                  <div className="space-y-0.5">
                    <div className="text-gray-500 flex items-center gap-1 font-bold">
                      <span>▪</span>{" "}
                      <span>{isPt ? "Banco de Dados" : "Database"}</span>
                    </div>
                    <div className="pl-3 space-y-1">
                      <div
                        onClick={() => setActiveTab("database_editor")}
                        className={`cursor-pointer hover:text-blue-800 p-0.5 rounded text-[10px] ${activeTab === "database_editor" ? "bg-blue-50 font-bold text-blue-900 border border-blue-200" : ""}`}
                      >
                        • {isPt ? "Editor do Firestore" : "Firestore Editor"}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content Pane */}
      <div className="flex-1 bg-white p-5 min-h-screen text-black overflow-y-auto select-text font-sans">
        {/* breadcrumb info */}
        <div className="flex justify-between items-center border-b border-dashed border-gray-300 pb-2 mb-4 select-none">
          <div className="text-gray-600 text-[11px] font-sans">
            {isPt ? "Conectado como:" : "Logged as:"}{" "}
            <span className="font-bold text-red-700">
              {profile?.displayName}
            </span>{" "}
            ({adminRole?.toUpperCase()})
          </div>
        </div>

        {/* Render Tab Content */}
        <div className="z-10 relative">
          {/* TAB: OVERVIEW */}
          {activeTab === "dashboard" && (
            <div className="space-y-6">
              {/* Active System Metrics Quick Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-center">
                <div className="p-3 border border-gray-300 bg-white shadow-xs">
                  <div className="text-2xl font-mono font-bold text-gray-950">
                    {users.length}
                  </div>
                  <div className="text-[10px] font-bold text-gray-500 uppercase mt-1">
                    {isPt ? "Contas de Usuários" : "Registered Users"}
                  </div>
                </div>
                <div className="p-3 border border-gray-300 bg-white shadow-xs">
                  <div className="text-2xl font-mono font-bold text-slate-900">
                    {games.length}
                  </div>
                  <div className="text-[10px] font-bold text-gray-500 uppercase mt-1">
                    {isPt ? "Mapas / Locais Ativos" : "Active Games"}
                  </div>
                </div>
                <div className="p-3 border border-gray-300 bg-white shadow-xs">
                  <div className="text-2xl font-mono font-bold text-indigo-950">
                    {assets.length}
                  </div>
                  <div className="text-[10px] font-bold text-gray-500 uppercase mt-1">
                    {isPt ? "Itens do Catálogo" : "Catalog Assets"}
                  </div>
                </div>
                <div className="p-3 border border-gray-300 bg-white shadow-xs">
                  <div className="text-2xl font-mono font-bold text-rose-800">
                    {reports.length}
                  </div>
                  <div className="text-[10px] font-bold text-gray-500 uppercase mt-1">
                    {isPt ? "Denúncias Ativas" : "Active Abuse Reports"}
                  </div>
                </div>
              </div>

              {/* Economy Metrics */}
              <div className="classic-box bg-white">
                <div className="classic-box-header bg-slate-800 text-white flex justify-between items-center text-xs">
                  <span>
                    {isPt ? "Economia do Jogo" : "Game Economy Overview"}
                  </span>
                </div>
                <div className="classic-box-content p-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="bg-sky-50/50 p-3 rounded border border-sky-100 text-center">
                      <div className="text-sm font-semibold text-sky-950">
                        P${" "}
                        {users
                          .reduce((acc, u) => acc + (u.parts || 0), 0)
                          .toLocaleString()}
                      </div>
                      <div className="text-[9px] font-extrabold text-sky-700 uppercase mt-1">
                        {isPt ? "Parts em Circulação" : "Parts in Circulation"}
                      </div>
                    </div>
                    <div className="bg-emerald-50/50 p-3 rounded border border-emerald-100 text-center">
                      <div className="text-sm font-semibold text-emerald-950">
                        P${" "}
                        {Math.round(
                          assets.reduce((acc, a) => acc + (a.price || 0), 0),
                        ).toLocaleString()}
                      </div>
                      <div className="text-[9px] font-extrabold text-emerald-700 uppercase mt-1">
                        {isPt ? "Valor do Catálogo" : "Total Catalog Value"}
                      </div>
                    </div>
                    <div className="bg-amber-50/50 p-3 rounded border border-amber-100 text-center">
                      <div className="text-sm font-semibold text-amber-950">
                        {assets
                          .reduce((acc, a) => acc + ((a as any).sales || 0), 0)
                          .toLocaleString()}
                      </div>
                      <div className="text-[9px] font-extrabold text-amber-700 uppercase mt-1">
                        {isPt
                          ? "Vendas Totais do Catálogo"
                          : "Total Catalog Sales"}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Announcements Panel & CO Actions Row */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Left Box: Active System Announcements */}
                <div className="classic-box">
                  <div className="classic-box-header bg-slate-800 text-white text-xs">
                    {isPt
                      ? "Publicar Comunicado"
                      : "Publish System Announcement"}
                  </div>
                  <div className="classic-box-content space-y-4 bg-white p-3">
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-gray-500 block">
                        {isPt ? "Título do Comunicado:" : "Subject / Title:"}
                      </label>
                      <input
                        type="text"
                        value={announcementTitle}
                        onChange={(e) => setAnnouncementTitle(e.target.value)}
                        placeholder={isPt ? "Assunto..." : "Subject..."}
                        className="w-full border border-gray-400 p-1.5 text-xs bg-white text-black outline-none focus:border-blue-500 rounded"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[10px] font-bold uppercase text-gray-500 block">
                        {isPt ? "Mensagem:" : "Message:"}
                      </label>
                      <textarea
                        value={announcement}
                        onChange={(e) => setAnnouncement(e.target.value)}
                        placeholder={isPt ? "Mensagem..." : "Message..."}
                        className="w-full h-24 border border-gray-400 p-1.5 text-xs bg-white text-black outline-none focus:border-blue-500 resize-none font-sans rounded"
                      />
                    </div>
                    <button
                      onClick={handleSendAnnouncement}
                      className="w-full py-1.5 bg-[#0066b3] text-white border border-blue-700 rounded text-xs font-bold uppercase hover:bg-blue-800 cursor-pointer transition-colors"
                    >
                      {isPt ? "Publicar Anúncio" : "Publish Announcement"}
                    </button>
                  </div>
                </div>

                {/* Right Box: CO Promotion authorizations */}
                <div className="classic-box">
                  <div className="classic-box-header bg-slate-800 text-white text-xs">
                    {isPt
                      ? "Fila de Cargos Pendentes"
                      : "Pending Role Approvals"}
                  </div>
                  <div className="classic-box-content p-3 space-y-3 bg-white min-h-[140px]">
                    {adminRole !== "co" ? (
                      <div className="text-xs text-gray-500 italic p-4 text-center">
                        {isPt
                          ? "Este painel é restrito para o Owner."
                          : "This panel is restricted to the Owner."}
                      </div>
                    ) : pendingPromotions.length === 0 ? (
                      <div className="text-[11px] text-gray-500 italic p-4 text-center">
                        {isPt
                          ? "Nenhuma promoção de cargo pendente."
                          : "No staff role promotions are pending validation."}
                      </div>
                    ) : (
                      <div className="space-y-3 font-sans">
                        <div className="text-[10px] font-bold uppercase text-purple-700">
                          {isPt
                            ? "Ações de Promoção Pendentes:"
                            : "Pending Promotion Actions:"}
                        </div>
                        {pendingPromotions.map((u) => (
                          <div
                            key={u.uid}
                            className="p-3 bg-purple-50 border border-purple-200 rounded flex justify-between items-center text-xs"
                          >
                            <div>
                              <span className="font-bold text-gray-950">
                                {u.displayName}
                              </span>
                              <span className="text-[10px] text-gray-400 ml-2">
                                {isPt ? "por" : "by"} {u.promotionBy || "N/A"}
                              </span>
                            </div>
                            <div className="flex gap-1.5 font-sans">
                              <button
                                onClick={() => handleApprovePromotion(u, true)}
                                className="px-2.5 py-1 bg-green-600 text-white font-extrabold uppercase rounded text-[9px] hover:bg-green-700 cursor-pointer"
                              >
                                {isPt ? "Aprovar Mod" : "Approve Mod"}
                              </button>
                              <button
                                onClick={() => handleApprovePromotion(u, false)}
                                className="px-2.5 py-1 bg-red-600 text-white font-extrabold uppercase rounded text-[9px] hover:bg-red-700 cursor-pointer"
                              >
                                {isPt ? "Rejeitar" : "Reject"}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: USERS LIST */}
          {activeTab === "users" && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[580px]">
              {/* Left Column: Users Browser List */}
              <div className="lg:col-span-4 space-y-4">
                <div className="classic-box bg-white">
                  <div className="classic-box-header flex justify-between items-center bg-gray-800">
                    <span>{adminT.searchAndModUsers}</span>
                  </div>
                  <div className="p-3 bg-gray-50 border-b border-gray-200">
                    <input
                      type="text"
                      placeholder={adminT.searchPlaceholder}
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      className="w-full text-xs px-2.5 py-1.5 focus:border-blue-500 outline-none border border-gray-300 bg-white rounded h-8 text-black font-sans"
                    />
                    <div className="text-[9px] text-gray-400 mt-1 uppercase font-mono tracking-wider">
                      {language === "pt"
                        ? "Resultados Encontrados:"
                        : "Found accounts count:"}{" "}
                      {filteredUsers.length}
                    </div>
                  </div>
                  <div className="classic-box-content p-0 max-h-[600px] overflow-y-auto divide-y divide-gray-100">
                    {filteredUsers.length === 0 ? (
                      <div className="p-4 text-center text-gray-400 italic text-xs">
                        {isPt
                          ? "Nenhum usuário encontrado."
                          : "No matching users found."}
                      </div>
                    ) : (
                      filteredUsers.map((u) => {
                        const isBanned =
                          u.bannedUntil === "permanent" ||
                          (u.bannedUntil &&
                            new Date(u.bannedUntil) > new Date());
                        const isCurrentSelection = selectedUser?.uid === u.uid;
                        const hasActiveWarnings =
                          u.warnings && u.warnings.length > 0;
                        return (
                          <div
                            key={u.uid}
                            onClick={() => {
                              setSelectedUser(u);
                              setInternalNote(u.internalNotes || "");
                            }}
                            className={`p-3 cursor-pointer text-left transition-colors font-sans flex items-start gap-3 justify-between ${isCurrentSelection ? "bg-blue-50 border-l-4 border-blue-600" : "hover:bg-gray-50/70"} ${isBanned ? "bg-red-50/40" : ""}`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="font-extrabold text-xs text-blue-900 truncate flex items-center gap-1.5">
                                <span>{u.displayName}</span>
                                {u.isWhitelisted && (
                                  <span className="bg-blue-100 text-blue-800 text-[8px] font-bold px-1 rounded">
                                    WL
                                  </span>
                                )}
                                {u.isMuted && (
                                  <span className="bg-amber-100 text-amber-800 text-[8px] font-bold px-1 rounded">
                                    MUTED
                                  </span>
                                )}
                              </div>
                              <div className="text-[9.5px] text-gray-400 font-mono mt-0.5">
                                ID: {u.sequentialId || "N/A"}
                              </div>

                              {/* Badges/Roles indicators */}
                              <div className="flex gap-1.5 mt-1">
                                <span className="text-[9px] font-bold text-gray-500 uppercase">
                                  {getRoleLabel(u)}
                                </span>
                                {isBanned && (
                                  <span className="text-[8px] font-bold text-red-600 uppercase">
                                    🛑 BAN
                                  </span>
                                )}
                                {hasActiveWarnings && (
                                  <span className="text-[8px] font-bold text-amber-600 uppercase">
                                    ⚠️ {u.warnings.length} WARN
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="shrink-0 flex items-center">
                              <div
                                className={`w-2.5 h-2.5 rounded-full ${u.status && u.status !== "offline" ? "bg-green-500" : "bg-gray-300"}`}
                                title={u.status || "offline"}
                              ></div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {/* Right Column: Moderation Workspace Workspace */}
              <div className="lg:col-span-8">
                {!selectedUser ? (
                  <div className="h-full border border-dashed border-gray-300 rounded flex flex-col items-center justify-center p-8 bg-gray-50 text-center select-none font-sans">
                    <h3 className="text-xs font-bold text-gray-500 uppercase">
                      {isPt
                        ? "Selecione um usuário para moderar"
                        : "Select a user to moderate"}
                    </h3>
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Selected Account Overview */}
                    <div className="classic-box bg-white">
                      <div className="classic-box-header bg-slate-800 flex justify-between items-center text-xs">
                        <span>
                          {isPt ? "Dados da Conta: " : "Account Details: "}{" "}
                          <strong className="text-amber-400">
                            {selectedUser.displayName}
                          </strong>
                        </span>
                        <button
                          onClick={() => setSelectedUser(null)}
                          className="text-white hover:text-red-400 font-black text-xs px-1 cursor-pointer"
                        >
                          CLOSE ✕
                        </button>
                      </div>
                      <div className="classic-box-content p-4 space-y-4">
                        {/* Identity row */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-sans">
                          <div className="space-y-1 col-span-1 border-r border-gray-100 pr-2">
                            <div>
                              <strong>DisplayName:</strong>{" "}
                              <span className="font-extrabold text-blue-900">
                                {selectedUser.displayName}
                              </span>
                            </div>
                            <div>
                              <strong>ID:</strong>{" "}
                              <span className="font-bold text-gray-950">
                                #{selectedUser.sequentialId || "None"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 mt-1">
                              <strong>
                                {isPt ? "Status Ativo:" : "Live Status:"}
                              </strong>
                              <span
                                className={`px-1.5 py-px rounded-full text-[9px] font-extrabold uppercase ${selectedUser.status && selectedUser.status !== "offline" ? "bg-green-100 text-green-800" : "bg-gray-100 text-gray-500"}`}
                              >
                                {selectedUser.status &&
                                selectedUser.status !== "offline"
                                  ? selectedUser.status === "ingame"
                                    ? "IN GAME"
                                    : "ON WEB"
                                  : "OFFLINE"}
                              </span>
                              {selectedUser.status &&
                                selectedUser.status !== "offline" && (
                                  <button
                                    onClick={() => handleKickUser(selectedUser)}
                                    className="px-1.5 py-px bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-[9px] uppercase rounded-xs cursor-pointer ml-2"
                                  >
                                    {isPt ? "Desconectar" : "Disconnect"}
                                  </button>
                                )}
                            </div>
                            <div>
                              <strong>
                                {isPt ? "Última vez online:" : "Last Active:"}
                              </strong>{" "}
                              <span className="text-gray-600">
                                {selectedUser.createdAt
                                  ? new Date(
                                      selectedUser.createdAt,
                                    ).toLocaleDateString()
                                  : "N/A"}
                              </span>
                            </div>
                          </div>

                          {/* Balance and Role modifier info */}
                          <div className="space-y-2 col-span-1">
                            <div>
                              <strong>{isPt ? "Partes:" : "Partes:"}</strong>
                              <div className="flex items-center gap-1 mt-1 font-mono">
                                <button
                                  onClick={async () => {
                                    const current = selectedUser.parts || 0;
                                    const next = Math.max(0, current - 10);
                                    setSelectedUser({
                                      ...selectedUser,
                                      parts: next,
                                    });
                                    await updateDoc(
                                      doc(db, "users", selectedUser.uid),
                                      { parts: next },
                                    );
                                    await logAudit(
                                      "parts_adjusted",
                                      selectedUser.displayName,
                                      selectedUser.uid,
                                      `Decreased parts to ${next}`,
                                    );
                                  }}
                                  className="px-1.5 py-0.5 bg-gray-200 hover:bg-gray-300 rounded font-black text-[10px] cursor-pointer"
                                  title="-10"
                                >
                                  -
                                </button>

                                <input
                                  type="number"
                                  value={selectedUser.parts || 0}
                                  onChange={async (e) => {
                                    const val = parseInt(e.target.value);
                                    const next = isNaN(val) ? 0 : val;
                                    setSelectedUser({
                                      ...selectedUser,
                                      parts: next,
                                    });
                                  }}
                                  onBlur={async () => {
                                    const next = selectedUser.parts || 0;
                                    await updateDoc(
                                      doc(db, "users", selectedUser.uid),
                                      { parts: next },
                                    );
                                    await logAudit(
                                      "parts_adjusted",
                                      selectedUser.displayName,
                                      selectedUser.uid,
                                      `Set parts to ${next}`,
                                    );
                                  }}
                                  onKeyDown={async (e) => {
                                    if (e.key === "Enter") {
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className="w-16 text-center border border-gray-300 p-0.5 bg-white text-black font-extrabold text-[11px] font-sans"
                                />

                                <button
                                  onClick={async () => {
                                    const current = selectedUser.parts || 0;
                                    const next = current + 10;
                                    setSelectedUser({
                                      ...selectedUser,
                                      parts: next,
                                    });
                                    await updateDoc(
                                      doc(db, "users", selectedUser.uid),
                                      { parts: next },
                                    );
                                    await logAudit(
                                      "parts_adjusted",
                                      selectedUser.displayName,
                                      selectedUser.uid,
                                      `Increased parts to ${next}`,
                                    );
                                  }}
                                  className="px-1.5 py-0.5 bg-gray-200 hover:bg-gray-300 rounded font-black text-[10px] cursor-pointer"
                                  title="+10"
                                >
                                  +
                                </button>
                              </div>
                            </div>

                            <div>
                              <strong>{isPt ? "Cargo:" : "Rank:"}</strong>
                              <div className="mt-1">
                                {adminRole === "co" ? (
                                  <select
                                    value={
                                      selectedUser.role ||
                                      (selectedUser.isAdmin ? "co" : "")
                                    }
                                    onChange={(e) =>
                                      handleAssignRole(
                                        selectedUser,
                                        (e.target.value as any) || null,
                                      )
                                    }
                                    className="text-[11px] border border-gray-300 p-1 bg-white rounded text-black font-semibold cursor-pointer w-full font-sans"
                                  >
                                    <option value="">
                                      {language === "pt" ? "Usuário" : "User"}
                                    </option>
                                    <option value="mod">
                                      {language === "pt"
                                        ? "Moderador"
                                        : "Moderator"}
                                    </option>
                                    <option value="dev">
                                      {language === "pt"
                                        ? "Desenvolvedador"
                                        : "Developer"}
                                    </option>
                                    <option value="co">
                                      {language === "pt"
                                        ? "Administrador"
                                        : "Administrator"}
                                    </option>
                                  </select>
                                ) : (
                                  <span className="font-mono text-[10.5px] text-purple-700 block mt-1 uppercase font-bold">
                                    {getRoleLabel(selectedUser)}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>

                        <hr className="border-gray-200" />

                        {/* Active Warnings Subsegment */}
                        <div className="space-y-2">
                          <h4 className="text-[10px] font-black uppercase text-amber-700 select-none tracking-wider font-sans">
                            {isPt ? "AVISOS DO USUÁRIO" : "USER WARNINGS"}
                          </h4>
                          {!selectedUser.warnings ||
                          selectedUser.warnings.length === 0 ? (
                            <div className="text-[11px] text-gray-500 italic p-1">
                              {isPt
                                ? "Conta limpa. Sem registros de avisos pendentes."
                                : "Clean record. No outstanding active infractions."}
                            </div>
                          ) : (
                            <div className="space-y-1.5">
                              {selectedUser.warnings.map(
                                (w: any, idx: number) => (
                                  <div
                                    key={w.id || idx}
                                    className="p-2 border border-amber-200 bg-amber-50 rounded flex justify-between items-center text-[11px] font-sans"
                                  >
                                    <div>
                                      <span className="font-medium">
                                        "{w.reason}"
                                      </span>
                                      <span className="text-[9px] text-amber-600 block mt-0.5">
                                        Issued on{" "}
                                        {new Date(
                                          w.timestamp?.seconds * 1000 ||
                                            Date.now(),
                                        ).toLocaleDateString()}{" "}
                                        by {w.issuedBy}
                                      </span>
                                    </div>
                                    <button
                                      onClick={() =>
                                        handleRevokeWarning(selectedUser, w.id)
                                      }
                                      className="text-red-700 font-extrabold text-xs px-2 hover:bg-amber-100 rounded cursor-pointer"
                                      title="Revoke issue"
                                    >
                                      ✕
                                    </button>
                                  </div>
                                ),
                              )}
                            </div>
                          )}

                          {/* New Warning submission inline form */}
                          <div className="flex gap-2 items-center pt-1 font-sans">
                            <input
                              type="text"
                              placeholder=""
                              value={warnReason}
                              onChange={(e) => setWarnReason(e.target.value)}
                              className="flex-1 text-xs px-2 py-1.5 border border-gray-300 rounded outline-none bg-white text-black font-normal font-sans"
                            />
                            <button
                              onClick={async () => {
                                if (!warnReason.trim()) return;
                                await handleAddWarning(
                                  selectedUser,
                                  warnReason.trim(),
                                );
                                setWarnReason("");
                              }}
                              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-[10px] uppercase rounded cursor-pointer shrink-0 font-sans"
                            >
                              {isPt ? "Aplicar Aviso" : "Apply Warning"}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Vestindo / Wearing Panel */}
                    <div className="classic-box bg-white font-sans">
                      <div className="classic-box-header bg-slate-800 text-white text-xs">
                        <span>{isPt ? "Vestindo" : "Wearing"}</span>
                      </div>
                      <div className="classic-box-content p-4 space-y-3 bg-white text-xs">
                        {(() => {
                          const equippedHat = assets.find(
                            (a) => a.id === selectedUser.avatar?.hat,
                          );
                          const equippedShirt = assets.find(
                            (a) =>
                              (selectedUser.avatar?.shirtV2 && a.id === selectedUser.avatar.shirtV2) ||
                              (selectedUser.avatar?.shirtV2Url && a.imageUrl === selectedUser.avatar.shirtV2Url) ||
                              (selectedUser.avatar?.tshirt && a.id === selectedUser.avatar.tshirt) ||
                              (selectedUser.avatar?.tshirtUrl && a.imageUrl === selectedUser.avatar.tshirtUrl) ||
                              (selectedUser.avatar?.shirtUrl && a.imageUrl === selectedUser.avatar.shirtUrl),
                          );
                          const equippedFace = assets.find(
                            (a) => a.imageUrl === selectedUser.avatar?.faceUrl,
                          );

                          return (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-sans">
                              <div className="p-3 border border-gray-200 bg-gray-50 rounded flex flex-col justify-between">
                                <div className="font-extrabold text-gray-500 uppercase text-[9px] tracking-wider">
                                  {isPt ? "Chapéu" : "Hat"}
                                </div>
                                <div className="text-sm font-bold text-gray-900 mt-1 truncate">
                                  {equippedHat
                                    ? equippedHat.name
                                    : isPt
                                      ? "Nenhum"
                                      : "None"}
                                </div>
                              </div>
                              <div className="p-3 border border-gray-200 bg-gray-50 rounded flex flex-col justify-between">
                                <div className="font-extrabold text-gray-500 uppercase text-[9px] tracking-wider">
                                  {isPt ? "Camiseta" : "Shirt"}
                                </div>
                                <div className="text-sm font-bold text-gray-900 mt-1 truncate">
                                  {equippedShirt
                                    ? equippedShirt.name
                                    : isPt
                                      ? "Nenhuma"
                                      : "None"}
                                </div>
                              </div>
                              <div className="p-3 border border-gray-200 bg-gray-50 rounded flex flex-col justify-between">
                                <div className="font-extrabold text-gray-500 uppercase text-[9px] tracking-wider">
                                  {isPt ? "Rosto" : "Face"}
                                </div>
                                <div className="text-sm font-bold text-gray-900 mt-1 truncate">
                                  {equippedFace
                                    ? equippedFace.name
                                    : isPt
                                      ? "Padrão"
                                      : "Default"}
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB: MODERATION QUEUE (Catalog assets and games, reversible pending CO review) */}
          {activeTab === "moderation_queue" && (
            <div className="space-y-6">
              <div className="classic-box bg-white">
                <div className="classic-box-header bg-[#1e293b] flex justify-between items-center">
                  <span>
                    {language === "pt"
                      ? "Fila de Moderação de Conteúdo"
                      : "Content Moderation Queue"}
                  </span>
                  <span className="text-[10px] uppercase font-bold">
                    {language === "pt"
                      ? "Análise de Segurança e Revisão"
                      : "Security Analysis & Review"}
                  </span>
                </div>
                <div className="classic-box-content p-4 space-y-4">
                  {/* 1. Maps Pending CO */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-black uppercase text-gray-700 tracking-tight">
                      {language === "pt"
                        ? "Mapas e Lugares Ocultados Provisoriamente:"
                        : "Pending Maps & Places under warning:"}
                    </h3>
                    {moderatedGames.length === 0 ? (
                      <div className="text-[11px] text-gray-500 italic px-2">
                        {language === "pt"
                          ? "Nenhum mapa ocultado na fila de moderação."
                          : "No maps/games currently hidden in moderation queue."}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {moderatedGames.map((game) => (
                          <div
                            key={game.id}
                            className="p-3 bg-white border border-gray-300 rounded flex gap-4 shadow-xs items-center justify-between"
                          >
                            <div className="flex gap-3 items-center min-w-0">
                              <div className="w-14 h-9 bg-gray-100 border border-gray-300 overflow-hidden shrink-0">
                                <img
                                  src={getGameThumbnail(game.thumbnail, game.sequentialId || game.id)}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="min-w-0">
                                <div className="font-extrabold text-xs truncate text-black">
                                  {game.title}
                                </div>
                                <div className="text-[9px] text-gray-400">
                                  by{" "}
                                  <span className="font-bold">
                                    {game.creator}
                                  </span>{" "}
                                  |{" "}
                                  {language === "pt"
                                    ? "Aprovação pendente"
                                    : "Pending approval"}
                                </div>
                              </div>
                            </div>
                            {adminRole === "co" ? (
                              <div className="flex gap-1.5 shrink-0">
                                <button
                                  onClick={() =>
                                    handleCOModerationConcl(
                                      "game",
                                      game.id,
                                      true,
                                    )
                                  }
                                  className="px-2 py-1 bg-red-600 text-white rounded text-[9px] font-black uppercase hover:bg-red-700 cursor-pointer"
                                >
                                  {language === "pt"
                                    ? "Deletar de Vez"
                                    : "Delete De Vez"}
                                </button>
                                <button
                                  onClick={() =>
                                    handleCOModerationConcl(
                                      "game",
                                      game.id,
                                      false,
                                    )
                                  }
                                  className="px-2 py-1 bg-green-600 text-white rounded text-[9px] font-black uppercase hover:bg-green-700 cursor-pointer"
                                >
                                  {language === "pt" ? "Restaurar" : "Restore"}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[9px] text-amber-600 font-extrabold uppercase italic">
                                {language === "pt"
                                  ? "Aguardando aprovação final"
                                  : "Awaiting final approval"}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <hr className="border-gray-200" />

                  {/* 2. Clothing Items Pending CO */}
                  <div className="space-y-2">
                    <h3 className="text-xs font-black uppercase text-gray-700 tracking-tight">
                      {language === "pt"
                        ? "Itens de Roupas Pendentes:"
                        : "Pending Custom Catalog Assets:"}
                    </h3>
                    {moderatedAssets.length === 0 ? (
                      <div className="text-[11px] text-gray-500 italic px-2">
                        {language === "pt"
                          ? "Nenhuma roupa pendente."
                          : "No clothing catalog items currently hidden in moderation queue."}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {moderatedAssets.map((asset) => (
                          <div
                            key={asset.id}
                            className="p-3 bg-white border border-gray-300 rounded flex gap-4 shadow-xs items-center justify-between font-sans"
                          >
                            <div className="flex gap-3 items-center min-w-0">
                              <div className="w-10 h-10 bg-[#eaeaea] border border-gray-300 flex items-center justify-center font-bold text-lg rounded shrink-0">
                                👕
                              </div>
                              <div className="min-w-0">
                                <div className="font-extrabold text-xs truncate text-black">
                                  {asset.name}
                                </div>
                                <div className="text-[9px] text-gray-400">
                                  by {asset.creator || "SYSTEM"} |{" "}
                                  {language === "pt" ? "tipo" : "type"}:{" "}
                                  <span className="font-bold">
                                    {asset.type}
                                  </span>
                                </div>
                              </div>
                            </div>
                            {adminRole === "co" ? (
                              <div className="flex gap-1.5 shrink-0">
                                <button
                                  onClick={() =>
                                    handleCOModerationConcl(
                                      "asset",
                                      asset.id!,
                                      true,
                                    )
                                  }
                                  className="px-2 py-1 bg-red-600 text-white rounded text-[9px] font-black uppercase hover:bg-red-700 cursor-pointer"
                                >
                                  {language === "pt"
                                    ? "Deletar de Vez"
                                    : "Delete De Vez"}
                                </button>
                                <button
                                  onClick={() =>
                                    handleCOModerationConcl(
                                      "asset",
                                      asset.id!,
                                      false,
                                    )
                                  }
                                  className="px-2 py-1 bg-green-600 text-white rounded text-[9px] font-black uppercase hover:bg-green-700 cursor-pointer"
                                >
                                  {language === "pt" ? "Restaurar" : "Restore"}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[9px] text-amber-600 font-extrabold uppercase italic">
                                {language === "pt"
                                  ? "Aguardando aprovação final"
                                  : "Awaiting final approval"}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Public soft moderation search section for Mods & Devs */}
              <div className="classic-box">
                <div className="classic-box-header bg-gray-800">
                  {language === "pt"
                    ? "Localizador de Moderação de Mapas e Itens Públicos"
                    : "Public Maps & Catalog moderation finder"}
                </div>
                <div className="classic-box-content p-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Public games listed */}
                    <div className="space-y-3">
                      <h3 className="text-xs font-black uppercase border-b border-gray-200 pb-1 text-gray-800">
                        {language === "pt"
                          ? "Mapas de Jogos Ativos:"
                          : "Active Game Maps:"}
                      </h3>
                      <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto font-sans">
                        {games
                          .filter((g) => !(g as any).isModerated)
                          .map((game) => (
                            <div
                              key={game.id}
                              className="py-2.5 flex items-center justify-between text-xs font-sans"
                            >
                              <div className="truncate pr-4 min-w-0 font-sans">
                                <div className="font-extrabold truncate text-black">
                                  {game.title}
                                </div>
                                <div className="text-[9px] text-gray-400">
                                  by {game.creator}
                                </div>
                              </div>
                              <button
                                onClick={() =>
                                  handleSoftDelete("game", game.id)
                                }
                                className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[9px] uppercase rounded cursor-pointer"
                              >
                                {language === "pt"
                                  ? "Colocar em observação"
                                  : "Soft Delete"}
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>

                    {/* Public custom clothing listed */}
                    <div className="space-y-3 font-sans">
                      <h3 className="text-xs font-black uppercase border-b border-gray-200 pb-1 text-gray-800">
                        {language === "pt"
                          ? "Itens Ativos do Catálogo:"
                          : "Active Catalog Items:"}
                      </h3>
                      <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto font-sans">
                        {assets
                          .filter((a) => !(a as any).isModerated)
                          .map((asset) => (
                            <div
                              key={asset.id}
                              className="py-2.5 flex items-center justify-between text-xs font-sans"
                            >
                              <div className="truncate pr-4 min-w-0 font-sans">
                                <div className="font-extrabold truncate text-black">
                                  {asset.name}
                                </div>
                                <div className="text-[9px] text-gray-400">
                                  {language === "pt" ? "tipo" : "type"}:{" "}
                                  {asset.type} | price: P$ {asset.price}
                                </div>
                              </div>
                              <button
                                onClick={() =>
                                  handleSoftDelete("asset", asset.id!)
                                }
                                className="px-2 py-0.5 bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-[9px] uppercase rounded cursor-pointer"
                              >
                                {language === "pt"
                                  ? "Colocar em observação"
                                  : "Soft Delete"}
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: REPORTS */}
          {activeTab === "reports" && (() => {
            const formatReason = (r: any) => {
              const raw = r.reason || r.motivo || r.reportReason || r.description || r.details;
              if (!raw) return language === "pt" ? "Não especificado" : "Not specified";
              if (language === "pt") {
                switch (raw) {
                  case "Swearing": return "Linguagem Imprópria / Palavrões";
                  case "Bullying": return "Assédio / Bullying";
                  case "Cheating/Exploiting": return "Trapaça / Exploit";
                  case "Inappropriate Content": return "Conteúdo Inadequado";
                  case "Inappropriate Username": return "Nome Inadequado";
                  case "Scamming": return "Golpe / Scam";
                  case "Outro":
                  case "Other": return "Outro";
                  default: return raw;
                }
              }
              return raw;
            };

            const inGameList = reports.filter((r) => r.type === "in_game_report" || r.gameId || r.serverId);
            const gamesList = reports.filter((r) => r.type === "game" && !r.serverId && r.targetType !== "player");
            const assetsList = reports.filter((r) => r.type === "asset" || r.targetType === "asset");

            const filteredReports = reports.filter((r) => {
              if (reportFilter === "in_game") {
                if (r.type !== "in_game_report" && !r.gameId && !r.serverId) return false;
              } else if (reportFilter === "game") {
                if (r.type !== "game" || r.targetType === "player") return false;
              } else if (reportFilter === "asset") {
                if (r.type !== "asset" && r.targetType !== "asset") return false;
              }

              if (reportSearch.trim()) {
                const q = reportSearch.toLowerCase().trim();
                const reasonStr = (r.reason || r.motivo || "").toLowerCase();
                const targetNameStr = (r.reportedName || r.targetName || r.reportedPlayer || "").toLowerCase();
                const targetIdStr = (r.reportedUid || r.reportedId || r.targetId || "").toLowerCase();
                const reporterNameStr = (r.reporterName || r.reporter || "").toLowerCase();
                const gameTitleStr = (r.gameTitle || "").toLowerCase();
                const detailsStr = (r.details || r.description || "").toLowerCase();

                return (
                  reasonStr.includes(q) ||
                  targetNameStr.includes(q) ||
                  targetIdStr.includes(q) ||
                  reporterNameStr.includes(q) ||
                  gameTitleStr.includes(q) ||
                  detailsStr.includes(q)
                );
              }
              return true;
            });

            // Sort newest first
            filteredReports.sort((a, b) => {
              const timeA = a.createdAt
                ? (typeof a.createdAt === "number" ? a.createdAt : new Date(a.createdAt).getTime())
                : (a.timestamp?.seconds ? a.timestamp.seconds * 1000 : 0);
              const timeB = b.createdAt
                ? (typeof b.createdAt === "number" ? b.createdAt : new Date(b.createdAt).getTime())
                : (b.timestamp?.seconds ? b.timestamp.seconds * 1000 : 0);
              return timeB - timeA;
            });

            return (
              <div className="classic-box">
                <div className="classic-box-header bg-[#555] flex justify-between items-center text-xs">
                  <span>
                    {language === "pt"
                      ? "Fila de Moderação de Denúncias"
                      : "Abuse Reports Moderation Queue"}
                  </span>
                  <span className="font-mono text-[10px]">
                    {language === "pt" ? "Total" : "Total"}: {reports.length}
                  </span>
                </div>

                <div className="classic-box-content p-3 space-y-3 font-sans">
                  {/* Filter and Search Bar */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-300 pb-2">
                    {/* Filter Links */}
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-bold text-gray-600">
                        {language === "pt" ? "Filtrar:" : "Filter:"}
                      </span>
                      <button
                        onClick={() => setReportFilter("all")}
                        className={`text-xs cursor-pointer ${
                          reportFilter === "all"
                            ? "font-bold text-black underline"
                            : "text-[#0066b3] hover:underline"
                        }`}
                      >
                        {language === "pt" ? "Todas" : "All"} ({reports.length})
                      </button>
                      <span className="text-gray-400">|</span>
                      <button
                        onClick={() => setReportFilter("in_game")}
                        className={`text-xs cursor-pointer ${
                          reportFilter === "in_game"
                            ? "font-bold text-black underline"
                            : "text-[#0066b3] hover:underline"
                        }`}
                      >
                        In-Game ({inGameList.length})
                      </button>
                      <span className="text-gray-400">|</span>
                      <button
                        onClick={() => setReportFilter("game")}
                        className={`text-xs cursor-pointer ${
                          reportFilter === "game"
                            ? "font-bold text-black underline"
                            : "text-[#0066b3] hover:underline"
                        }`}
                      >
                        {language === "pt" ? "Jogos" : "Games"} ({gamesList.length})
                      </button>
                      <span className="text-gray-400">|</span>
                      <button
                        onClick={() => setReportFilter("asset")}
                        className={`text-xs cursor-pointer ${
                          reportFilter === "asset"
                            ? "font-bold text-black underline"
                            : "text-[#0066b3] hover:underline"
                        }`}
                      >
                        {language === "pt" ? "Itens" : "Assets"} ({assetsList.length})
                      </button>
                    </div>

                    {/* Search Input */}
                    <div className="flex items-center gap-1">
                      <span className="text-xs text-gray-500 font-bold">
                        {language === "pt" ? "Buscar:" : "Search:"}
                      </span>
                      <input
                        type="text"
                        value={reportSearch}
                        onChange={(e) => setReportSearch(e.target.value)}
                        placeholder={
                          language === "pt"
                            ? "Alvo, motivo, denunciante..."
                            : "Target, reason, reporter..."
                        }
                        className="px-2 py-0.5 text-xs border border-gray-400 bg-white text-black outline-none focus:border-blue-600 w-48 font-sans"
                      />
                    </div>
                  </div>

                  {/* Reports Table */}
                  {filteredReports.length === 0 ? (
                    <div className="text-xs text-gray-500 italic p-6 text-center">
                      {reports.length === 0
                        ? language === "pt"
                          ? "Nenhuma denúncia pendente."
                          : "No abuse reports pending."
                        : language === "pt"
                        ? "Nenhuma denúncia encontrada para esta busca."
                        : "No abuse reports found matching current criteria."}
                    </div>
                  ) : (
                    <div className="border border-gray-400 overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead>
                          <tr className="bg-[#e6e6e6] border-b border-gray-400 text-gray-800 text-[11px]">
                            <th className="p-2 border-r border-gray-300 w-28">
                              {language === "pt" ? "Data / Tipo" : "Date / Type"}
                            </th>
                            <th className="p-2 border-r border-gray-300 w-44">
                              {language === "pt" ? "Alvo Denunciado" : "Reported Target"}
                            </th>
                            <th className="p-2 border-r border-gray-300">
                              {language === "pt" ? "Motivo & Detalhes" : "Reason & Details"}
                            </th>
                            <th className="p-2 border-r border-gray-300 w-36">
                              {language === "pt" ? "Denunciante" : "Reporter"}
                            </th>
                            <th className="p-2 text-right w-44">
                              {language === "pt" ? "Ações" : "Actions"}
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-200 bg-white">
                          {filteredReports.map((r) => {
                            const isPlayer =
                              r.targetType === "player" ||
                              (r.type === "in_game_report" && r.reportedUid && r.reportedUid !== r.gameId && r.reportedUid !== "in_game") ||
                              (!r.targetType && r.reportedName && r.reportedName !== r.gameTitle && r.reportedName !== "In-Game World");

                            const targetName =
                              r.reportedName ||
                              r.targetName ||
                              r.reportedPlayer ||
                              (r.type === "game" ? r.gameTitle : null) ||
                              (language === "pt" ? "Alvo Desconhecido" : "Unknown Target");

                            const targetId =
                              r.reportedUid ||
                              r.reportedId ||
                              r.targetUid ||
                              r.targetId ||
                              "N/A";

                            const inGameTitle =
                              r.gameTitle ||
                              (r.gameId ? games.find((g) => g.id === r.gameId)?.title : null) ||
                              (r.type === "in_game_report" && !isPlayer ? targetName : null);

                            const inGameId = r.gameId || (r.type === "game" ? r.reportedId : null);

                            const reporterName =
                              r.reporterName ||
                              r.reporter ||
                              (language === "pt" ? "Convidado" : "Guest");

                            const reporterUid = r.reporterUid || r.reporterId || "guest";

                            const matchedTargetUser = users.find(
                              (u) =>
                                (targetId !== "N/A" && targetId !== "in_game" && u.uid === targetId) ||
                                (u.displayName && u.displayName.toLowerCase() === targetName.toLowerCase()) ||
                                (u.sequentialId && String(u.sequentialId) === String(targetId))
                            );

                            const matchedReporterUser = users.find(
                              (u) =>
                                (reporterUid !== "guest" && reporterUid !== "N/A" && u.uid === reporterUid) ||
                                (u.displayName && u.displayName.toLowerCase() === reporterName.toLowerCase())
                            );

                            const matchedGame = games.find(
                              (g) =>
                                g.id === inGameId ||
                                g.id === r.reportedId ||
                                (r.gameSequentialId && g.sequentialId === Number(r.gameSequentialId)) ||
                                (inGameTitle && g.title.toLowerCase() === inGameTitle.toLowerCase())
                            );

                            const formattedDate = r.createdAt
                              ? typeof r.createdAt === "number"
                                ? new Date(r.createdAt).toLocaleString(language === "pt" ? "pt-BR" : "en-US")
                                : new Date(r.createdAt).toLocaleString(language === "pt" ? "pt-BR" : "en-US")
                              : r.timestamp?.seconds
                              ? new Date(r.timestamp.seconds * 1000).toLocaleString(language === "pt" ? "pt-BR" : "en-US")
                              : "-";

                            const reasonText = formatReason(r);
                            const detailsText = r.details || r.description || r.message;

                            return (
                              <tr key={r.id} className="hover:bg-yellow-50/50 align-top">
                                {/* Col 1: Date & Type */}
                                <td className="p-2 border-r border-gray-200">
                                  <div className="font-bold text-gray-900 text-[11px]">
                                    {r.type === "in_game_report" || r.gameId ? (
                                      isPlayer ? "In-Game (Player)" : "In-Game (Place)"
                                    ) : r.type === "game" ? (
                                      "Place"
                                    ) : r.type === "asset" ? (
                                      "Asset"
                                    ) : (
                                      "General"
                                    )}
                                  </div>
                                  <div className="text-[10px] text-gray-500 font-mono mt-0.5">
                                    {formattedDate}
                                  </div>
                                </td>

                                {/* Col 2: Target */}
                                <td className="p-2 border-r border-gray-200">
                                  <div className="font-bold text-black text-xs">
                                    {targetName}
                                  </div>
                                  <div className="text-[10px] text-gray-500 font-mono mt-0.5">
                                    ID: {matchedTargetUser?.sequentialId || targetId}
                                  </div>

                                  {isPlayer && (
                                    <div className="mt-1 flex items-center gap-1 text-[10px]">
                                      <Link
                                        to={`/user/${matchedTargetUser?.sequentialId || matchedTargetUser?.uid || targetId}`}
                                        target="_blank"
                                        className="text-[#0066b3] hover:underline"
                                      >
                                        [Perfil]
                                      </Link>
                                      {matchedTargetUser?.bannedUntil ? (
                                        <span className="text-red-700 font-bold">
                                          (Banido)
                                        </span>
                                      ) : null}
                                      {matchedTargetUser?.warnings && matchedTargetUser.warnings.length > 0 ? (
                                        <span className="text-amber-700">
                                          ({matchedTargetUser.warnings.length} aviso)
                                        </span>
                                      ) : null}
                                    </div>
                                  )}

                                  {(r.targetType === "asset" || r.type === "asset") && (
                                    <div className="mt-1 text-[10px]">
                                      <Link
                                        to={`/catalog/${targetId}`}
                                        target="_blank"
                                        className="text-[#0066b3] hover:underline"
                                      >
                                        [Abrir Item]
                                      </Link>
                                    </div>
                                  )}

                                  {!isPlayer && r.targetType !== "asset" && r.type !== "asset" && (matchedGame || inGameId || targetId !== "N/A") && (
                                    <div className="mt-1 text-[10px]">
                                      <Link
                                        to={`/games/${matchedGame?.sequentialId || matchedGame?.id || inGameId || targetId}`}
                                        target="_blank"
                                        className="text-[#0066b3] hover:underline"
                                      >
                                        [Abrir Lugar]
                                      </Link>
                                    </div>
                                  )}
                                </td>

                                {/* Col 3: Reason & Details */}
                                <td className="p-2 border-r border-gray-200 space-y-1">
                                  <div>
                                    <span className="font-bold text-red-800">
                                      {reasonText}
                                    </span>
                                  </div>

                                  {inGameTitle && (
                                    <div className="text-[10px] text-gray-600">
                                      <span className="font-bold">Lugar:</span> {inGameTitle}{" "}
                                      {r.serverId ? `(Servidor: ${r.serverId})` : ""}
                                    </div>
                                  )}

                                  {detailsText ? (
                                    <div className="text-[11px] text-gray-800 bg-gray-50 border border-gray-300 p-1.5 whitespace-pre-wrap mt-1">
                                      {detailsText}
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-gray-400 italic">
                                      {language === "pt"
                                        ? "Sem descrição adicional."
                                        : "No additional description."}
                                    </div>
                                  )}
                                </td>

                                {/* Col 4: Reporter */}
                                <td className="p-2 border-r border-gray-200">
                                  <div className="font-bold text-gray-900 text-xs">
                                    {reporterName}
                                  </div>
                                  <div className="text-[10px] text-gray-500 font-mono mt-0.5">
                                    {reporterUid}
                                  </div>
                                  {matchedReporterUser && (
                                    <div className="mt-1 text-[10px]">
                                      <Link
                                        to={`/user/${matchedReporterUser.sequentialId || matchedReporterUser.uid}`}
                                        target="_blank"
                                        className="text-[#0066b3] hover:underline"
                                      >
                                        [Ver Conta]
                                      </Link>
                                    </div>
                                  )}
                                </td>

                                {/* Col 5: Actions */}
                                <td className="p-2 text-right">
                                  <div className="flex flex-col items-end gap-1">
                                    {isPlayer && (
                                      <div className="flex items-center gap-1">
                                        <button
                                          onClick={() => {
                                            setShowWarnModal(
                                              matchedTargetUser ||
                                                ({
                                                  uid: targetId,
                                                  displayName: targetName,
                                                } as any)
                                            );
                                            setWarnReason(reasonText);
                                          }}
                                          className="btn-classic text-[10px] py-0.5 px-2 bg-yellow-100 hover:bg-yellow-200 border-gray-400 text-black cursor-pointer"
                                        >
                                          Avisar
                                        </button>
                                        <button
                                          onClick={() => {
                                            setShowBanModal(
                                              matchedTargetUser ||
                                                ({
                                                  uid: targetId,
                                                  displayName: targetName,
                                                } as any)
                                            );
                                            setBanReason(reasonText);
                                          }}
                                          className="btn-classic text-[10px] py-0.5 px-2 bg-red-100 hover:bg-red-200 border-gray-400 text-red-900 font-bold cursor-pointer"
                                        >
                                          Banir
                                        </button>
                                      </div>
                                    )}

                                    <button
                                      onClick={async () => {
                                        const confirmMsg =
                                          language === "pt"
                                            ? "Deseja descartar e remover esta denúncia?"
                                            : "Dismiss and remove this report?";
                                        const confirmFn = (window as any).customConfirm;
                                        const confirmed = confirmFn ? await confirmFn(confirmMsg) : false;
                                        if (!confirmed) return;

                                        try {
                                          await deleteDoc(doc(db, "reports", r.id));
                                        } catch (err: any) {
                                          alert(
                                            (language === "pt" ? "Erro ao excluir: " : "Error: ") +
                                              err.message
                                          );
                                        }
                                      }}
                                      className="btn-classic text-[10px] py-0.5 px-2 text-gray-700 hover:text-black border-gray-400 cursor-pointer mt-0.5"
                                    >
                                      {language === "pt" ? "Descartar" : "Dismiss"}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* TAB: AUDIT LOGS */}
          {activeTab === "audit_logs" && (
            <div className="space-y-4">
              <div className="classic-box">
                <div className="classic-box-header flex justify-between items-center bg-[#1e293b]">
                  <span>
                    {language === "pt"
                      ? "Registros de Logs de Auditoria"
                      : "Audit Logs System Record"}
                  </span>
                  <span className="text-[10px] font-mono tracking-wider">
                    Total logs: {auditLogs.length}
                  </span>
                </div>
                <div className="classic-box-content p-4 space-y-4 font-sans bg-white">
                  {/* Filters */}
                  <div className="flex flex-wrap gap-3 items-center bg-gray-50 p-3 border border-gray-200 rounded">
                    <div className="text-xs font-bold text-gray-700">
                      {language === "pt" ? "Filtros:" : "Filters:"}
                    </div>
                    <input
                      type="text"
                      placeholder={
                        language === "pt"
                          ? "Buscar nos logs..."
                          : "Search logs, actors, actions..."
                      }
                      value={logSearch || ""}
                      onChange={(e) => setLogSearch(e.target.value)}
                      className="text-xs px-2.5 py-1.5 border border-gray-300 rounded outline-none w-64 text-black font-normal bg-white"
                    />
                    <select
                      value={logActionFilter || ""}
                      onChange={(e) => setLogActionFilter(e.target.value)}
                      className="text-xs border border-gray-300 p-1.5 bg-white rounded cursor-pointer font-bold text-gray-700"
                    >
                      <option value="">
                        {language === "pt" ? "Todas as Ações" : "All Actions"}
                      </option>
                      <option value="system_settings_updated">
                        system_settings_updated
                      </option>
                      <option value="global_announcement_published">
                        global_announcement_published
                      </option>
                      <option value="warn_issued">warn_issued</option>
                      <option value="promotion_requested">
                        promotion_requested
                      </option>
                      <option value="role_changed">role_changed</option>
                      <option value="promotion_approved">
                        promotion_approved
                      </option>
                      <option value="promotion_rejected">
                        promotion_rejected
                      </option>
                      <option value="ban_issued">ban_issued</option>
                      <option value="ban_revoked">ban_revoked</option>
                      <option value="parts_adjusted">parts_adjusted</option>
                      <option value="soft_delete_game">soft_delete_game</option>
                      <option value="soft_delete_asset">
                        soft_delete_asset
                      </option>
                      <option value="hard_delete_game">hard_delete_game</option>
                      <option value="hard_delete_asset">
                        hard_delete_asset
                      </option>
                      <option value="restore_game">restore_game</option>
                      <option value="restore_asset">restore_asset</option>
                      <option value="database_modified">
                        database_modified
                      </option>
                    </select>
                  </div>

                  {/* Logs list rendered */}
                  <div className="border border-gray-200 rounded overflow-x-auto">
                    <table className="w-full text-xs text-left border-collapse font-sans">
                      <thead className="bg-gray-100 uppercase text-[9px] font-bold border-b border-gray-200 text-gray-600">
                        <tr>
                          <th className="p-3 w-1/5">
                            {language === "pt" ? "Data / Hora" : "Timestamp"}
                          </th>
                          <th className="p-3 w-[15%]">
                            {language === "pt" ? "Ação" : "Action"}
                          </th>
                          <th className="p-3 w-[15%]">
                            {language === "pt"
                              ? "Executor (Staff)"
                              : "Actor (Staff)"}
                          </th>
                          <th className="p-3 w-[15%]">
                            {language === "pt" ? "Alvo" : "Target"}
                          </th>
                          <th className="p-3 w-1/3">
                            {language === "pt" ? "Detalhes" : "Details"}
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 font-sans">
                        {auditLogs
                          .filter((log) => {
                            if (
                              logActionFilter &&
                              log.action !== logActionFilter
                            )
                              return false;
                            if (logSearch) {
                              const term = logSearch.toLowerCase();
                              return (
                                log.action?.toLowerCase().includes(term) ||
                                log.actor?.toLowerCase().includes(term) ||
                                log.target?.toLowerCase().includes(term) ||
                                log.details?.toLowerCase().includes(term) ||
                                log.actorUid?.toLowerCase().includes(term) ||
                                log.targetUid?.toLowerCase().includes(term)
                              );
                            }
                            return true;
                          })
                          .slice(0, 150) // Limit display size to keep browser super fast
                          .map((log) => {
                            let actionColor =
                              "bg-gray-100 text-gray-800 border-gray-350";
                            if (log.action === "warn_issued")
                              actionColor =
                                "bg-amber-100 text-amber-800 border-amber-300";
                            else if (log.action === "ban_issued")
                              actionColor =
                                "bg-red-100 text-red-800 border-red-300";
                            else if (log.action === "ban_revoked")
                              actionColor =
                                "bg-emerald-100 text-emerald-800 border-emerald-300";
                            else if (log.action === "parts_adjusted")
                              actionColor =
                                "bg-green-100 text-green-800 border-green-300";
                            else if (log.action?.startsWith("soft_delete"))
                              actionColor =
                                "bg-orange-100 text-orange-850 border-orange-300";
                            else if (log.action?.startsWith("hard_delete"))
                              actionColor =
                                "bg-red-200 text-red-900 border-red-400 font-bold";
                            else if (
                              log.action === "role_changed" ||
                              log.action?.startsWith("promotion")
                            )
                              actionColor =
                                "bg-purple-100 text-purple-800 border-purple-300";
                            else if (log.action === "database_modified")
                              actionColor =
                                "bg-indigo-100 text-indigo-800 border-indigo-300";
                            else if (log.action === "system_settings_updated")
                              actionColor =
                                "bg-blue-100 text-blue-800 border-blue-300";

                            return (
                              <tr
                                key={log.id}
                                className="hover:bg-gray-50 flex-row"
                              >
                                <td className="p-3 text-[10px] text-gray-500 font-mono whitespace-nowrap">
                                  {log.timestamp
                                    ? new Date(log.timestamp).toLocaleString()
                                    : "N/A"}
                                </td>
                                <td className="p-3 whitespace-nowrap">
                                  <span
                                    className={`inline-block px-1.5 py-0.5 rounded text-[9px] font-black uppercase border select-none ${actionColor}`}
                                  >
                                    {log.action}
                                  </span>
                                </td>
                                <td className="p-3 font-semibold text-gray-800">
                                  <div>{log.actor}</div>
                                  <div className="text-[8.5px] text-gray-400 font-mono truncate max-w-[120px]">
                                    {log.actorUid}
                                  </div>
                                </td>
                                <td className="p-3 font-semibold text-gray-800">
                                  <div>{log.target}</div>
                                  <div className="text-[8.5px] text-gray-400 font-mono truncate max-w-[124px]">
                                    {log.targetUid}
                                  </div>
                                </td>
                                <td className="p-3 text-gray-600 max-w-sm font-sans break-all text-[11px]">
                                  {log.details}
                                </td>
                              </tr>
                            );
                          })}
                        {auditLogs.length === 0 && (
                          <tr>
                            <td
                              colSpan={5}
                              className="p-8 text-center text-gray-400 italic font-mono"
                            >
                              {language === "pt"
                                ? "Nenhum log de auditoria registrado no banco de dados."
                                : "No audit system logs found in database."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: DATABASE EDITOR (CO ONLY INTEGRATED DB INTERACTION PANEL) */}
          {activeTab === "database_editor" && adminRole === "co" && (
            <div className="space-y-6">
              <div className="classic-box bg-[#1b1c1e]">
                <div className="classic-box-header bg-[#222] flex justify-between items-center text-xs">
                  <span>
                    {language === "pt"
                      ? "Editor do banco de dados"
                      : "Database editor"}
                  </span>
                </div>
                <div className="classic-box-content p-4 text-xs font-sans text-gray-300 grid grid-cols-12 gap-6 min-h-[500px]">
                  {/* Selector col */}
                  <div className="col-span-12 md:col-span-4 space-y-4">
                    <div className="space-y-1">
                      <label className="text-[10px] uppercase font-bold text-gray-400">
                        {language === "pt"
                          ? "Escolher Coleção:"
                          : "Choose Collection:"}
                      </label>
                      <select
                        value={selectedCollection}
                        onChange={(e) => {
                          setSelectedCollection(e.target.value as any);
                          setEditingDocId(null);
                          setEditingDocJson("");
                        }}
                        className="w-full bg-[#2a2c31] border border-gray-700 text-white p-2 rounded outline-none focus:border-red-500 cursor-pointer text-xs"
                      >
                        <option value="users">users Collection</option>
                        <option value="games">games Collection</option>
                        <option value="assets">assets Collection</option>
                        <option value="reports">reports Collection</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="text-[10px] uppercase font-bold text-gray-400">
                        {language === "pt"
                          ? "Buscar ID ou nome do campo:"
                          : "Search ID or field name:"}
                      </label>
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "Buscar documento de registro..."
                            : "Search record document..."
                        }
                        value={dbSearch}
                        onChange={(e) => setDbSearch(e.target.value)}
                        className="w-full bg-[#222428] border border-gray-700 text-white p-2 rounded outline-none text-xs focus:border-red-500"
                      />
                    </div>

                    {/* Documents list */}
                    <div className="space-y-1 border border-gray-800 rounded bg-[#222428] p-1">
                      <span className="text-[9px] uppercase font-bold text-gray-500 block px-2.5 py-1">
                        {language === "pt"
                          ? "Lista de Documentos de Registro:"
                          : "Record Documents list:"}
                      </span>
                      <div className="divide-y divide-gray-850 h-80 overflow-y-auto font-mono text-[10px] space-y-0.5">
                        {dbDocs
                          .filter(
                            (doc) =>
                              doc.id
                                ?.toLowerCase()
                                .includes(dbSearch.toLowerCase()) ||
                              JSON.stringify(doc)
                                ?.toLowerCase()
                                .includes(dbSearch.toLowerCase()),
                          )
                          .map((doc) => (
                            <div
                              key={doc.id}
                              onClick={() => {
                                setEditingDocId(doc.id);
                                // Keep display format clean with proper indentation
                                setEditingDocJson(JSON.stringify(doc, null, 2));
                              }}
                              className={`p-2 cursor-pointer truncate rounded select-none ${editingDocId === doc.id ? "bg-red-900 border-l-2 border-red-500 text-white font-extrabold" : "hover:bg-[#2e3137] text-gray-300"}`}
                            >
                              📄 {doc.id}
                            </div>
                          ))}
                      </div>
                    </div>
                  </div>

                  {/* Direct Editing / raw JSON Col */}
                  <div className="col-span-12 md:col-span-8 flex flex-col justify-start space-y-4">
                    {editingDocId ? (
                      <div className="flex-1 flex flex-col space-y-3">
                        <div className="flex justify-between items-center flex-wrap gap-2">
                          <div>
                            <span className="text-white text-xs block font-bold">
                              Document ID:{" "}
                              <span className="font-mono bg-yellow-900 px-1.5 py-0.5 text-yellow-300 text-[10.5px] rounded">
                                {editingDocId}
                              </span>
                            </span>
                            <span className="text-[9.5px] text-gray-400 mt-1 block">
                              {language === "pt"
                                ? "Coleção selecionada"
                                : "Selected collection"}
                              :{" "}
                              <span className="uppercase font-bold text-gray-300">
                                {selectedCollection}
                              </span>
                            </span>
                          </div>
                          <div className="flex gap-2">
                            <button
                              onClick={() => {
                                setEditingDocId(null);
                                setEditingDocJson("");
                              }}
                              className="bg-gray-700 text-white px-3 py-1.5 rounded uppercase font-bold text-[10px] hover:bg-gray-600 cursor-pointer"
                            >
                              {language === "pt" ? "Cancelar" : "Cancel"}
                            </button>
                            <button
                              onClick={handleSaveDocToFirestore}
                              className="bg-red-600 text-white px-4 py-1.5 rounded uppercase font-extrabold text-[10px] hover:bg-red-700 cursor-pointer shadow-[1px_1px_4px_rgba(0,0,0,0.5)]"
                            >
                              {language === "pt"
                                ? "Salvar alterações no Firestore"
                                : "Save changes inside Firestore"}
                            </button>
                          </div>
                        </div>

                        <div className="flex-1">
                          <textarea
                            value={editingDocJson}
                            onChange={(e) => setEditingDocJson(e.target.value)}
                            className="w-full h-[360px] bg-[#111] border border-gray-800 text-green-400 font-mono text-[10.5px] p-3 rounded focus:outline-none focus:border-red-600 leading-normal scrollbar-thin shadow-inner"
                            spellCheck={false}
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-[#111113] border border-gray-850 rounded text-center">
                        <h4 className="text-gray-400 text-xs uppercase font-bold">
                          {language === "pt"
                            ? "Nenhum documento selecionado"
                            : "No Document Selected"}
                        </h4>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: SERVER CONTROLS (CO ONLY SETTINGS) */}
          {activeTab === "server_controls" && adminRole === "co" && (
            <div className="space-y-6">
              <div className="classic-box">
                <div className="classic-box-header bg-gray-800">
                  {language === "pt"
                    ? "Controles Globais do Servidor do Website"
                    : "Global Website Server Controls"}
                </div>
                <div className="classic-box-content p-4 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Maintenance block switch */}
                    <div className="p-4 border border-gray-300 bg-white rounded space-y-3 shadow-xs">
                      <h3 className="text-xs font-black uppercase text-gray-800">
                        {language === "pt"
                          ? "Modo de Manutenção Ativo"
                          : "Under Maintenance Mode"}
                      </h3>
                      <div className="flex items-center justify-between pt-2">
                        <span
                          className={`text-xs font-black font-sans uppercase ${globalSettings?.maintenanceMode ? "text-red-600" : "text-green-600"}`}
                        >
                          {language === "pt" ? "Estado" : "State"}:{" "}
                          {globalSettings?.maintenanceMode
                            ? language === "pt"
                              ? "🚨 Bloqueado (Manutenção Ativa)"
                              : "🚨 Locked (Maintenance Active)"
                            : language === "pt"
                              ? "✅ Público (Online)"
                              : "✅ Public (Online)"}
                        </span>
                        <button
                          onClick={() =>
                            handleUpdateSystemSettings({
                              maintenanceMode: !globalSettings?.maintenanceMode,
                            })
                          }
                          className={`px-4 py-1.5 rounded font-black text-xs uppercase shadow cursor-pointer border ${globalSettings?.maintenanceMode ? "bg-red-600 hover:bg-red-700 text-white border-red-700" : "bg-gray-100 hover:bg-gray-200 text-black border-gray-400"}`}
                        >
                          {globalSettings?.maintenanceMode
                            ? language === "pt"
                              ? "Desativar"
                              : "Turn OFF"
                            : language === "pt"
                              ? "Ativar"
                              : "Turn ON"}
                        </button>
                      </div>
                    </div>
                    {/* Server Shutdown */}
                    <div className="p-4 border border-gray-300 bg-white rounded space-y-3 shadow-xs">
                      <h3 className="text-xs font-black uppercase text-gray-800">
                        {language === "pt" ? "Derrubar Todos os Servidores" : "Shutdown All Servers"}
                      </h3>
                      <button
                        onClick={() => handleUpdateSystemSettings({ shutdownServers: true })}
                        className="w-full bg-red-600 hover:bg-red-700 text-white font-black text-xs uppercase py-2 rounded shadow cursor-pointer"
                      >
                        {language === "pt" ? "Derrubar Servidores" : "Shutdown"}
                      </button>
                    </div>

                    <div className="p-4 border border-gray-300 bg-white rounded space-y-3 shadow-xs font-sans">
                      <h3 className="text-xs font-black uppercase text-gray-800">
                        {language === "pt"
                          ? "Fechar Cadastro de Novas Contas"
                          : "Close Account Registration"}
                      </h3>
                      <div className="flex items-center justify-between pt-2">
                        <span
                          className={`text-xs font-black font-sans uppercase ${globalSettings?.registrationEnabled === false ? "text-red-600" : "text-green-600"}`}
                        >
                          {language === "pt" ? "Estado" : "State"}:{" "}
                          {globalSettings?.registrationEnabled === false
                            ? language === "pt"
                              ? "🔒 Registros Bloqueados"
                              : "🔒 Registration Closed"
                            : language === "pt"
                              ? "✅ Liberado para Registro"
                              : "✅ Open for Guest signup"}
                        </span>
                        <button
                          onClick={() =>
                            handleUpdateSystemSettings({
                              registrationEnabled:
                                globalSettings?.registrationEnabled === false
                                  ? true
                                  : false,
                            })
                          }
                          className={`px-4 py-1.5 rounded font-black text-xs uppercase shadow cursor-pointer border ${globalSettings?.registrationEnabled === false ? "bg-green-600 hover:bg-green-700 text-white border-green-700" : "bg-red-600 hover:bg-red-700 text-white border-red-700"}`}
                        >
                          {globalSettings?.registrationEnabled === false
                            ? language === "pt"
                              ? "Abrir cadastros"
                              : "Open registrations"
                            : language === "pt"
                              ? "Fechar cadastros"
                              : "Close registrations"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div className="classic-box">
                <div className="classic-box-header bg-gray-700">
                  {language === "pt"
                    ? "Ferramentas Especiais"
                    : "Special Tools"}
                </div>
                <div className="classic-box-content p-4 font-sans grid grid-cols-1 md:grid-cols-2 gap-6">
                  {/* Biblioteca de Imagens Fix */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt" ? "Biblioteca de Imagens" : "Image Library"}
                    </h4>
                    <button
                      onClick={handleFixImageLibrary}
                      disabled={isFixingLibrary}
                      className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-blue-400 text-white font-black text-xs uppercase py-2 px-4 rounded shadow cursor-pointer"
                    >
                      {isFixingLibrary 
                        ? (language === "pt" ? "Corrigindo..." : "Fixing...") 
                        : (language === "pt" ? "Corrigir IDs e Contadores" : "Fix IDs and Counters")}
                    </button>
                  </div>

                  {/* 1. Adv Ban */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt" ? "Banir Usuário" : "Ban User"}
                    </h4>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "Nome ou ID do usuário"
                            : "User ID or Username"
                        }
                        value={advBanId}
                        onChange={(e) => setAdvBanId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#cc0000] outline-none"
                      />
                      <select
                        value={advBanDuration}
                        onChange={(e) => setAdvBanDuration(e.target.value)}
                        className="w-full border p-2 text-xs text-black border-gray-300 rounded focus:border-[#cc0000] outline-none bg-white"
                      >
                        <option value="warning">
                          {language === "pt" ? "Avisar (Warning)" : "Warn (Warning)"}
                        </option>
                        <option value="1">
                          {language === "pt" ? "1 Dia" : "1 Day"}
                        </option>
                        <option value="3">
                          {language === "pt" ? "3 Dias" : "3 Days"}
                        </option>
                        <option value="7">
                          {language === "pt" ? "7 Dias" : "7 Days"}
                        </option>
                        <option value="14">
                          {language === "pt" ? "14 Dias" : "14 Days"}
                        </option>
                        <option value="permanent">
                          {language === "pt" ? "Permanente" : "Permanent"}
                        </option>
                      </select>
                      <textarea
                        placeholder={
                          language === "pt"
                            ? "Motivo (Opcional)"
                            : "Reason (Optional)"
                        }
                        value={advBanReason}
                        onChange={(e) => setAdvBanReason(e.target.value)}
                        className="w-full h-16 border p-2 text-xs text-black border-gray-300 rounded focus:border-[#cc0000] outline-none resize-none"
                      />
                      <button
                        onClick={handleAdvBan}
                        className={`w-full text-white font-bold py-2 rounded text-[12px] shadow-sm uppercase transition-colors ${
                          advBanDuration === "warning"
                            ? "bg-yellow-600 hover:bg-yellow-700"
                            : "bg-[#cc0000] hover:bg-red-800"
                        }`}
                      >
                        {advBanDuration === "warning"
                          ? language === "pt"
                            ? "Avisar Usuário"
                            : "Warn User"
                          : language === "pt"
                            ? "Banir"
                            : "Ban"}
                      </button>
                    </div>
                  </div>

                  {/* 2. Force Username Change */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt"
                        ? "Mudar Nome do Usuário"
                        : "Force Rename"}
                    </h4>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "Nome Atual ou ID"
                            : "Current Username or ID"
                        }
                        value={advForceNameId}
                        onChange={(e) => setAdvForceNameId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#0066cc] outline-none"
                      />
                      <input
                        type="text"
                        placeholder={
                          language === "pt" ? "Novo Nome" : "New Username"
                        }
                        value={advForceNameVal}
                        onChange={(e) => setAdvForceNameVal(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#0066cc] outline-none"
                      />
                      <button
                        onClick={handleAdvForceName}
                        className="w-full bg-[#0066cc] hover:bg-blue-800 text-white font-bold py-2 rounded text-[12px] shadow-sm uppercase mt-4 transition-colors"
                      >
                        {language === "pt" ? "Mudar Nome" : "Change Name"}
                      </button>
                    </div>
                  </div>

                  {/* 3. Give Item By ID */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt" ? "Dar Item ao Usuário" : "Give Item"}
                    </h4>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "Nome ou ID de quem vai receber"
                            : "Receiver Username or ID"
                        }
                        value={advGiveAssetUserId}
                        onChange={(e) => setAdvGiveAssetUserId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#009900] outline-none"
                      />
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "ID do Item no Catálogo"
                            : "Catalog Item ID"
                        }
                        value={advGiveAssetId}
                        onChange={(e) => setAdvGiveAssetId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#009900] outline-none"
                      />
                      <button
                        onClick={handleAdvGiveItem}
                        className="w-full bg-[#009900] hover:bg-green-800 text-white font-bold py-2 rounded text-[12px] shadow-sm uppercase mt-4 transition-colors"
                      >
                        {language === "pt" ? "Dar Item" : "Give Item"}
                      </button>
                    </div>
                  </div>

                  {/* 4. Substitute Assset Price */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt"
                        ? "Alterar Preço de Item"
                        : "Change Item Price"}
                    </h4>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "ID do Item no Catálogo"
                            : "Catalog Item ID"
                        }
                        value={advPriceAssetId}
                        onChange={(e) => setAdvPriceAssetId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#ff9900] outline-none"
                      />
                      <input
                        type="number"
                        placeholder={
                          language === "pt"
                            ? "Novo Preço (em Partes)"
                            : "New Price (in Parts)"
                        }
                        value={advPriceVal}
                        onChange={(e) => setAdvPriceVal(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-[#ff9900] outline-none"
                      />
                      <button
                        onClick={handleAdvChangePrice}
                        className="w-full bg-[#ff9900] hover:bg-orange-600 text-white font-bold py-2 rounded text-[12px] shadow-sm uppercase mt-4 transition-colors"
                      >
                        {language === "pt" ? "Alterar Preço" : "Change Price"}
                      </button>
                    </div>
                  </div>

                  {/* 5. Ban Catalog Item */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt"
                        ? "Banir Item do Catálogo"
                        : "Ban Catalog Item"}
                    </h4>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "ID do Item ou ID Sequencial"
                            : "Asset ID or Sequential ID"
                        }
                        value={bannedAssetId}
                        onChange={(e) => setBannedAssetId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-red-600 outline-none"
                      />
                      <button
                        onClick={handleBanCatalogAsset}
                        className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-2 rounded text-[12px] shadow-sm uppercase mt-4 transition-colors"
                      >
                        {language === "pt" ? "Banir Item" : "Ban Item"}
                      </button>
                    </div>
                  </div>

                  {/* 6. Ban Map (Game) */}
                  <div className="border border-gray-300 p-4 rounded shadow-sm bg-white">
                    <h4 className="text-[12px] font-bold text-gray-800 uppercase mb-3 border-b border-gray-200 pb-2">
                      {language === "pt"
                        ? "Banir Mapa (Zerar)"
                        : "Ban Map (Reset)"}
                    </h4>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder={
                          language === "pt"
                            ? "ID do Mapa ou ID Sequencial"
                            : "Game ID or Sequential ID"
                        }
                        value={bannedMapId}
                        onChange={(e) => setBannedMapId(e.target.value)}
                        className="w-full border p-2 border-gray-300 rounded text-xs text-black focus:border-red-600 outline-none"
                      />
                      <button
                        onClick={handleBanGameMap}
                        className="w-full bg-red-600 hover:bg-red-700 text-white font-bold py-2 rounded text-[12px] shadow-sm uppercase mt-4 transition-colors"
                      >
                        {language === "pt" ? "Banir Mapa" : "Ban Map"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB: SITE BANNERS (AVISOS DO SITE) */}
          {activeTab === "site_banners" && (
            <div className="classic-box">
              <div className="classic-box-header bg-amber-700 text-white flex justify-between items-center text-xs">
                <span className="flex items-center gap-2 font-bold">
                  <Megaphone size={14} />
                  {isPt ? "Avisos do Site" : "Site Notices"}
                </span>
                <span className="text-[10px] bg-amber-900/60 px-2 py-0.5 rounded font-mono font-bold">
                  {adminBanners.length} / 3 {isPt ? "avisos" : "notices"}
                </span>
              </div>

              <div className="classic-box-content p-4 space-y-4 bg-white">
                {/* Header Action Bar */}
                <div className="flex items-center justify-between gap-3 border-b border-gray-200 pb-3">
                  <button
                    type="button"
                    onClick={handleAddBanner}
                    disabled={adminBanners.length >= 3}
                    className={`px-3 py-1.5 rounded text-xs font-bold flex items-center gap-1.5 transition-all ${
                      adminBanners.length >= 3
                        ? "bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed"
                        : "bg-green-600 hover:bg-green-700 text-white border border-green-700 cursor-pointer shadow-xs"
                    }`}
                  >
                    <Plus size={14} />
                    {isPt ? "Adicionar Aviso" : "Add Notice"}
                  </button>

                  <button
                    type="button"
                    onClick={handleSaveSiteBanners}
                    disabled={isSavingBanners}
                    className={`px-4 py-1.5 rounded text-xs font-bold flex items-center gap-1.5 transition-all ${
                      bannerSaveSuccess
                        ? "bg-emerald-600 text-white border border-emerald-700"
                        : "bg-blue-600 hover:bg-blue-700 text-white border border-blue-700 cursor-pointer shadow-xs"
                    }`}
                  >
                    {bannerSaveSuccess ? (
                      <>
                        <Check size={14} />
                        {isPt ? "Salvo com sucesso!" : "Saved successfully!"}
                      </>
                    ) : isSavingBanners ? (
                      <>
                        <span className="animate-spin text-xs">⏳</span>
                        {isPt ? "Salvando..." : "Saving..."}
                      </>
                    ) : (
                      <>
                        <Check size={14} />
                        {isPt ? "Salvar Avisos" : "Save Notices"}
                      </>
                    )}
                  </button>
                </div>

                {/* Banners List */}
                {adminBanners.length === 0 ? (
                  <div className="py-8 border border-dashed border-gray-300 rounded text-center text-xs text-gray-500 bg-gray-50">
                    {isPt ? "Nenhum aviso configurado. Clique em 'Adicionar Aviso'." : "No notices set up. Click 'Add Notice'."}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {adminBanners.map((banner, index) => {
                      const currentBg = banner.bgColor || "#cc0000";
                      const textColor = getContrastTextColor(currentBg);

                      return (
                        <div
                          key={banner.id || index}
                          className="border border-gray-200 rounded p-3 bg-gray-50/50 space-y-2.5"
                        >
                          {/* Top row: Status, Label, Color, Delete */}
                          <div className="flex items-center justify-between gap-2 border-b border-gray-200 pb-2">
                            <div className="flex items-center gap-2">
                              <label className="flex items-center gap-1.5 text-xs font-bold text-gray-800 cursor-pointer select-none">
                                <input
                                  type="checkbox"
                                  checked={banner.enabled}
                                  onChange={(e) =>
                                    handleUpdateBanner(index, { enabled: e.target.checked })
                                  }
                                  className="cursor-pointer"
                                />
                                <span>{isPt ? "Aviso" : "Notice"}</span>
                              </label>
                              <span className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${banner.enabled ? "bg-green-100 text-green-800" : "bg-gray-200 text-gray-600"}`}>
                                {banner.enabled ? (isPt ? "Ativo" : "Active") : (isPt ? "Inativo" : "Disabled")}
                              </span>
                            </div>

                            <div className="flex items-center gap-2">
                              {/* Quick Color picker */}
                              <div className="flex items-center gap-1">
                                <input
                                  type="color"
                                  value={currentBg}
                                  onChange={(e) =>
                                    handleUpdateBanner(index, { bgColor: e.target.value })
                                  }
                                  className="w-6 h-6 rounded border border-gray-300 cursor-pointer p-0 bg-white"
                                  title={isPt ? "Cor da barra" : "Bar color"}
                                />
                                <span className="text-[10px] font-mono text-gray-600 uppercase">{currentBg}</span>
                              </div>

                              <button
                                type="button"
                                onClick={() => handleRemoveBanner(index)}
                                title={isPt ? "Remover" : "Remove"}
                                className="p-1 text-red-600 hover:bg-red-50 rounded cursor-pointer transition-colors"
                              >
                                <Trash2 size={14} />
                              </button>
                            </div>
                          </div>

                          {/* Inputs Row */}
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={banner.text || ""}
                              maxLength={200}
                              onChange={(e) =>
                                handleUpdateBanner(index, { text: e.target.value })
                              }
                              placeholder={isPt ? "Texto do aviso..." : "Notice text..."}
                              className="w-full border border-gray-300 rounded px-2.5 py-1 text-xs bg-white text-black outline-none focus:border-amber-600"
                            />
                            <input
                              type="text"
                              value={banner.link || ""}
                              onChange={(e) =>
                                handleUpdateBanner(index, { link: e.target.value })
                              }
                              placeholder={isPt ? "Link (opcional, ex: /catalog)" : "Link (optional, e.g. /catalog)"}
                              className="w-full border border-gray-300 rounded px-2.5 py-1 text-xs bg-white text-black font-mono outline-none focus:border-amber-600"
                            />
                          </div>

                          {/* Minimal Live Preview Stripe */}
                          {banner.text?.trim() && (
                            <div
                              style={{ backgroundColor: currentBg, color: textColor }}
                              className="w-full py-1 px-3 text-center text-xs font-bold rounded truncate shadow-xs"
                            >
                              {banner.text}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* MODAL: Warn Dialog tool */}
        {showWarnModal && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-white border-2 border-black rounded shadow-[4px_4px_0_rgba(0,0,0,1)] max-w-md w-full p-5 space-y-4">
              <h3 className="text-sm font-extrabold uppercase border-b border-gray-200 pb-2 text-gray-800">
                ⚠️ Issue Warning: {showWarnModal.displayName}
              </h3>
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-gray-500">
                  Reason text (User will see this modal dialog upon opening
                  page):
                </label>
                <textarea
                  value={warnReason}
                  onChange={(e) => setWarnReason(e.target.value)}
                  placeholder="Reason (e.g. Chat swearing violations inside general chat forum)..."
                  className="w-full h-28 border border-gray-300 p-2 text-xs rounded"
                />
              </div>
              <div className="flex justify-end gap-2.5">
                <button
                  onClick={() => setShowWarnModal(null)}
                  className="px-3 py-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-[11px] uppercase rounded border border-gray-400"
                >
                  Cancel
                </button>
                <button
                  onClick={handleWarnSubmit}
                  className="px-4 py-1 bg-amber-500 hover:bg-amber-600 text-white font-extrabold text-[11px] uppercase rounded border border-amber-600"
                >
                  Issue Warning
                </button>
              </div>
            </div>
          </div>
        )}

        {/* MODAL: Ban Dialog tool */}
        {showBanModal && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
            <div className="bg-white border-2 border-black rounded shadow-[4px_4px_0_rgba(0,0,0,1)] max-w-md w-full p-5 space-y-4">
              <h3 className="text-sm font-extrabold uppercase border-b border-gray-200 pb-2 text-gray-800">
                🛑 {language === "pt" ? "Banir usuário:" : "Ban user:"}{" "}
                {showBanModal.displayName}
              </h3>

              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-gray-500">
                  {language === "pt" ? "Duração:" : "Duration:"}
                </label>
                <select
                  value={banDuration}
                  onChange={(e) => setBanDuration(e.target.value)}
                  className="w-full border border-gray-300 p-1.5 text-xs bg-white rounded cursor-pointer font-semibold"
                >
                  <option value="1">
                    {language === "pt" ? "1 Dia" : "1 Day"}
                  </option>
                  <option value="3">
                    {language === "pt" ? "3 Dias" : "3 Days"}
                  </option>
                  {adminRole === "co" && (
                    <>
                      <option value="7">
                        {language === "pt" ? "7 Dias" : "7 Days"}
                      </option>
                      <option value="14">
                        {language === "pt" ? "14 Dias" : "14 Days"}
                      </option>
                      <option value="permanent">
                        {language === "pt" ? "Permanente" : "Permanent"}
                      </option>
                    </>
                  )}
                </select>
                {adminRole === "dev" && (
                  <span className="text-[9px] text-amber-600 font-semibold italic mt-0.5 block">
                    {language === "pt"
                      ? "Desenvolvedores podem banir por no máximo 3 dias. Para mais, você precisará de um Coordenador."
                      : "Developers can ban for at most 3 days. Elevated periods require a CO."}
                  </span>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-gray-500">
                  {language === "pt" ? "Motivo:" : "Reason:"}
                </label>
                <textarea
                  value={banReason}
                  onChange={(e) => setBanReason(e.target.value)}
                  placeholder={
                    language === "pt"
                      ? "Motivo do banimento (ex: Ofensas, hacks, roubo)..."
                      : "Reason for ban (e.g. Exploiting/cheating/stealing)..."
                  }
                  className="w-full h-24 border border-gray-300 p-2 text-xs rounded"
                />
              </div>

              <div className="flex justify-end gap-2.5">
                <button
                  onClick={() => setShowBanModal(null)}
                  className="px-3 py-1 bg-gray-100 border border-gray-400 hover:bg-gray-200 text-gray-700 font-bold text-[11px] uppercase rounded"
                  style={{ boxShadow: "2px 2px 0 rgba(0,0,0,0.2)" }}
                >
                  {language === "pt" ? "Cancelar" : "Cancel"}
                </button>
                <button
                  onClick={handleBanSubmit}
                  className="px-4 py-1 bg-[#cc0000] border border-red-800 hover:bg-red-700 text-white font-extrabold text-[11px] uppercase rounded"
                  style={{ boxShadow: "2px 2px 0 rgba(0,0,0,0.2)" }}
                >
                  {language === "pt" ? "Aplicar Banimento" : "Apply Ban"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function SettingsPage({
  user,
  profile,
  pwa,
}: {
  user: User | null;
  profile: UserProfile | null;
  pwa?: {
    isMobile: boolean;
    isInstalled: boolean;
    hasInstalledElsewhere?: boolean;
    openInstallPrompt: () => void;
    desktopAppShellPreferred: boolean;
    setDesktopAppShellPreferred: (enabled: boolean) => void;
  };
}) {
  const [displayName, setDisplayName] = useState(profile?.displayName || "");
  const [gender, setGender] = useState(profile?.gender || "");
  const [birthday, setBirthday] = useState(profile?.birthday || "");
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState("");
  const [error, setError] = useState("");
  const [resetting, setResetting] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [showEditEmail, setShowEditEmail] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState("");
  const [emailPasswordInput, setEmailPasswordInput] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deletePassword, setDeletePassword] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const navigate = useNavigate();
  const location = useLocation();
  const isMobileRoute = location.pathname.startsWith("/m/");
  const routePrefix = isMobileRoute ? "/m" : "";
  const { language: currentLang, setLanguage: updateLang } = useLanguage();
  const { chatEnabled, setChatEnabled, experimentalModeEnabled, setExperimentalModeEnabled } = useSettings();

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName || "");
      setGender(profile.gender || "");
      setBirthday(profile.birthday || "");
    }
  }, [profile]);

  if (!user || !profile) {
    return <Navigate to={isMobileRoute ? "/m/login" : "/"} replace />;
  }

  const isUnder13 = isAccountUnder13(profile.birthday || birthday);

  const isPasswordProvider = user.providerData.some(
    (p) => p.providerId === "password",
  );

  const hasRealAuthEmail = !isNoEmailAddress(user.email);
  const displayedEmail = isUnder13
    ? ""
    : hasRealAuthEmail
      ? user.email || ""
      : !isNoEmailAddress(profile.email)
        ? profile.email || ""
        : "";

  const handleSaveRecoveryEmail = async () => {
    setError("");
    setSuccess("");

    if (isUnder13) {
      setError(
        currentLang === "pt"
          ? "Contas de menores de 13 anos (-13) não podem adicionar ou alterar e-mail de forma alguma."
          : "Accounts under 13 (-13) cannot add or change an email address under any circumstances."
      );
      return;
    }

    const cleanNewEmail = newEmailInput.trim();
    if (!cleanNewEmail || !cleanNewEmail.includes("@") || isNoEmailAddress(cleanNewEmail)) {
      setError(
        currentLang === "pt"
          ? "Por favor, digite um endereço de e-mail válido."
          : "Please enter a valid email address."
      );
      return;
    }
    if (isPasswordProvider && !emailPasswordInput) {
      setError(
        currentLang === "pt"
          ? "Confirme sua senha atual para vincular o e-mail."
          : "Please confirm your current password to link your email."
      );
      return;
    }

    setSavingEmail(true);
    try {
      if (isPasswordProvider && user.email) {
        const credential = EmailAuthProvider.credential(
          user.email,
          emailPasswordInput
        );
        await reauthenticateWithCredential(user, credential);
      }

      let usedVerificationLink = false;
      try {
        await updateEmail(user, cleanNewEmail);
      } catch (updateErr: any) {
        if (updateErr?.code === "auth/operation-not-allowed") {
          auth.languageCode = currentLang === "pt" ? "pt" : "en";
          await verifyBeforeUpdateEmail(user, cleanNewEmail);
          usedVerificationLink = true;
        } else {
          throw updateErr;
        }
      }

      await setDoc(
        doc(db, "users", user.uid, "private", "info"),
        { email: cleanNewEmail },
        { merge: true }
      );

      if (emailPasswordInput) {
        const encryptedTarget =
          usedVerificationLink && user.email
            ? `${cleanNewEmail}|${user.email}`
            : cleanNewEmail;
        await syncEncryptedUsernameAuth(user.uid, encryptedTarget, emailPasswordInput);
      }

      setShowEditEmail(false);
      setNewEmailInput("");
      setEmailPasswordInput("");

      const msg = usedVerificationLink
        ? currentLang === "pt"
          ? `Enviamos um link de confirmação para ${cleanNewEmail}! Clique no link recebido no seu e-mail (verifique também o Spam) para ativar a recuperação de senha.`
          : `We sent a confirmation link to ${cleanNewEmail}! Click the link in your email (check Spam too) to activate password recovery.`
        : currentLang === "pt"
          ? "E-mail vinculado com sucesso! Agora você pode recuperar sua senha por e-mail."
          : "Email linked successfully! You can now recover your password via email.";
      setSuccess(msg);
      alert(msg);
    } catch (err: any) {
      if (
        err?.code === "auth/wrong-password" ||
        err?.code === "auth/invalid-credential"
      ) {
        setError(
          currentLang === "pt"
            ? "Senha atual incorreta."
            : "Incorrect current password."
        );
      } else if (err?.code === "auth/email-already-in-use") {
        setError(
          currentLang === "pt"
            ? "Este endereço de e-mail já está em uso por outra conta."
            : "This email address is already in use by another account."
        );
      } else {
        setError(err?.message || String(err));
      }
    } finally {
      setSavingEmail(false);
    }
  };

  const handleResetPassword = async () => {
    if (isUnder13) {
      const msg =
        currentLang === "pt"
          ? "Contas de menores de 13 anos (-13) não possuem e-mail e não podem utilizar recuperação por e-mail."
          : "Accounts under 13 (-13) do not have email and cannot use email recovery.";
      setError(msg);
      alert(msg);
      return;
    }
    const targetEmail = hasRealAuthEmail ? user.email?.trim() : "";
    if (!targetEmail) {
      const msg = displayedEmail
        ? currentLang === "pt"
          ? `Confirme primeiro o link enviado para ${displayedEmail} (verifique sua caixa de entrada e Spam) para poder redefinir sua senha por e-mail.`
          : `Please confirm the link sent to ${displayedEmail} first (check your inbox and Spam) to reset your password by email.`
        : currentLang === "pt"
          ? "Nenhum e-mail cadastrado! Adicione um e-mail na seção 'Endereço de E-mail' acima para poder recuperar sua senha."
          : "No email linked! Add an email in the 'Email Address' section above to recover your password.";
      setError(msg);
      alert(msg);
      return;
    }
    setResetting(true);
    setError("");
    setSuccess("");
    try {
      auth.languageCode = currentLang === "pt" ? "pt" : "en";
      await sendPasswordResetEmail(auth, targetEmail);
      const msg =
        currentLang === "pt"
          ? `E-mail de redefinição de senha enviado para ${targetEmail}! Verifique sua caixa de entrada e a pasta de Spam.`
          : `Password reset email sent to ${targetEmail}! Please check your inbox and Spam folder.`;
      setSuccess(msg);
      alert(msg);
    } catch (err: any) {
      const errMsg =
        currentLang === "pt"
          ? "Erro ao enviar e-mail de redefinição: " + (err.message || err)
          : "Failed to send password reset email: " + (err.message || err);
      setError(errMsg);
      alert(errMsg);
    } finally {
      setResetting(false);
    }
  };

  const handleDirectPasswordChange = async () => {
    setError("");
    setSuccess("");
    if (!newPassword || newPassword.length < 6) {
      setError(
        currentLang === "pt"
          ? "A nova senha deve ter pelo menos 6 caracteres."
          : "New password must be at least 6 characters.",
      );
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError(
        currentLang === "pt"
          ? "As novas senhas não coincidem."
          : "New passwords do not match.",
      );
      return;
    }
    setChangingPassword(true);
    try {
      if (isPasswordProvider && user.email && currentPassword) {
        const credential = EmailAuthProvider.credential(
          user.email,
          currentPassword,
        );
        await reauthenticateWithCredential(user, credential);
      }
      await updatePassword(user, newPassword);
      if (user.email) {
        await syncEncryptedUsernameAuth(user.uid, user.email, newPassword);
      }
      const msg =
        currentLang === "pt"
          ? "Senha alterada com sucesso!"
          : "Password changed successfully!";
      setSuccess(msg);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setShowChangePassword(false);
      alert(msg);
    } catch (err: any) {
      if (err.code === "auth/requires-recent-login" || err.code === "auth/invalid-credential" || err.code === "auth/wrong-password") {
        setError(
          currentLang === "pt"
            ? "Senha atual incorreta ou sessão expirada. Confirme sua senha atual corretamente."
            : "Incorrect current password or session expired. Please enter your current password.",
        );
      } else {
        setError(err.message || String(err));
      }
    } finally {
      setChangingPassword(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteError("");
    if (isPasswordProvider && !deletePassword) {
      setDeleteError(
        currentLang === "pt"
          ? "Digite sua senha atual para confirmar a exclusão da conta."
          : "Please enter your current password to confirm account deletion.",
      );
      return;
    }

    setDeletingAccount(true);
    try {
      // 1. Re-authenticate first so deleteUser won't fail with auth/requires-recent-login
      if (isPasswordProvider && user.email) {
        const credential = EmailAuthProvider.credential(
          user.email,
          deletePassword,
        );
        await reauthenticateWithCredential(user, credential);
      } else if (user.providerData.some((p) => p.providerId === "google.com")) {
        try {
          await reauthenticateWithPopup(user, new GoogleAuthProvider());
        } catch {
          // Proceed if popup isn't needed
        }
      }

      const targetUid = user.uid;
      (window as any).__brickla_deleting_account = true;

      // 2. Delete private PII doc, username lookup docs, and public Firestore user document while still authenticated
      await deleteDoc(doc(db, "users", targetUid, "private", "info")).catch(() => {});
      await deleteDoc(doc(db, "auth_usernames", targetUid)).catch(() => {});
      if (profile.displayName) {
        await deleteDoc(doc(db, "auth_usernames", profile.displayName.trim().toLowerCase())).catch(() => {});
      }
      await deleteDoc(doc(db, "users", targetUid));

      // 3. Delete Firebase Auth account
      await deleteUser(user);

      setShowDeleteModal(false);
      alert(
        currentLang === "pt"
          ? "Sua conta foi excluída permanentemente."
          : "Your account has been permanently deleted.",
      );
      navigate(isMobileRoute ? "/m/home" : "/");
    } catch (err: any) {
      console.error("Error deleting account:", err);
      if (
        err.code === "auth/wrong-password" ||
        err.code === "auth/invalid-credential"
      ) {
        setDeleteError(
          currentLang === "pt"
            ? "Senha incorreta. Tente novamente."
            : "Incorrect password. Please try again.",
        );
      } else if (err.code === "auth/requires-recent-login") {
        setDeleteError(
          currentLang === "pt"
            ? "Por segurança, faça logout e login novamente antes de excluir sua conta."
            : "For security, please log out and log back in before deleting your account.",
        );
      } else {
        setDeleteError(err.message || String(err));
      }
    } finally {
      (window as any).__brickla_deleting_account = false;
      setDeletingAccount(false);
    }
  };

  const handleUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      // Store personal gender and birthday strictly in the private subcollection
      await setDoc(
        doc(db, "users", user.uid, "private", "info"),
        {
          gender,
          birthday,
        },
        { merge: true }
      );

      setSuccess(
        currentLang === "pt"
          ? "Configurações atualizadas com sucesso!"
          : "Settings updated successfully!",
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6 py-8 p-4">
      <div className="border-b-2 border-gray-200 pb-2">
        <h1 className="text-2xl font-black italic uppercase tracking-tighter">
          {currentLang === "pt" ? "Configurações da Conta" : "Account Settings"}
        </h1>
      </div>

      <div className="classic-box">
        <div className="classic-box-header">
          {currentLang === "pt"
            ? "Informações do Perfil"
            : "Profile Information"}
        </div>
        <div className="classic-box-content">
          <form onSubmit={handleUpdate} className="space-y-6">
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">
                  {currentLang === "pt" ? "Nome de Exibição" : "Display Name"}
                </label>
                <input
                  type="text"
                  value={displayName}
                  readOnly
                  className="w-full border border-gray-300 p-2 text-xs font-bold bg-gray-100 cursor-not-allowed opacity-75"
                />
                <p className="text-[10px] text-gray-400 italic mt-1">
                  {currentLang === "pt"
                    ? "Alterações de nome de exibição devem ser tratadas apenas pelo suporte."
                    : "Username changes must be requested through support only."}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">
                    {currentLang === "pt" ? "Gênero" : "Gender"}
                  </label>
                  <select
                    value={gender}
                    onChange={(e) => setGender(e.target.value)}
                    disabled={!!profile.gender}
                    className={`w-full border border-gray-300 p-2 text-xs font-bold bg-white focus:border-blue-500 outline-none ${profile.gender ? "bg-gray-100 cursor-not-allowed opacity-70" : ""}`}
                  >
                    <option value="">
                      {currentLang === "pt"
                        ? "Não especificado"
                        : "Not specified"}
                    </option>
                    <option value="male">
                      {currentLang === "pt" ? "Menino" : "Boy"}
                    </option>
                    <option value="female">
                      {currentLang === "pt" ? "Menina" : "Girl"}
                    </option>
                    <option value="other">
                      {currentLang === "pt" ? "Outro" : "Other"}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-gray-500 mb-1">
                    {currentLang === "pt" ? "Data de Nascimento" : "Birthday"}
                  </label>
                  <input
                    type="date"
                    value={birthday}
                    onChange={(e) => setBirthday(e.target.value)}
                    disabled={!!profile.birthday}
                    className={`w-full border border-gray-300 p-2 text-xs font-bold bg-white focus:border-blue-500 outline-none ${profile.birthday ? "bg-gray-100 cursor-not-allowed opacity-70" : ""}`}
                  />
                </div>
              </div>

              {!isUnder13 && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-500">
                      {currentLang === "pt"
                        ? "Endereço de E-mail"
                        : "Email Address"}
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setShowEditEmail(!showEditEmail);
                        setNewEmailInput(displayedEmail);
                        setEmailPasswordInput("");
                      }}
                      className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
                    >
                      {displayedEmail
                        ? currentLang === "pt"
                          ? "Alterar E-mail"
                          : "Change Email"
                        : currentLang === "pt"
                          ? "+ Adicionar E-mail de Recuperação"
                          : "+ Add Recovery Email"}
                    </button>
                  </div>
                  <div className="bg-gray-100 p-2 rounded text-xs font-bold border border-gray-200 text-gray-600 flex items-center justify-between">
                    <span>
                      {displayedEmail ||
                        (currentLang === "pt"
                          ? "Nenhum e-mail cadastrado (adicione um para poder recuperar sua senha)"
                          : "No email linked (add one to be able to recover your password)")}
                    </span>
                    {!hasRealAuthEmail && displayedEmail && (
                      <span className="text-[10px] text-amber-700 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded">
                        {currentLang === "pt"
                          ? "Aguardando confirmação no e-mail"
                          : "Awaiting email confirmation"}
                      </span>
                    )}
                  </div>

                  {showEditEmail && (
                    <div className="bg-gray-50 border border-gray-300 p-3 rounded space-y-2.5 mt-2">
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
                          {currentLang === "pt"
                            ? "Seu E-mail (para recuperação de senha)"
                            : "Your Email (for password recovery)"}
                        </label>
                        <input
                          type="email"
                          value={newEmailInput}
                          onChange={(e) => setNewEmailInput(e.target.value)}
                          placeholder="exemplo@email.com"
                          className="w-full border border-gray-300 p-1.5 text-xs bg-white outline-none focus:border-blue-500"
                        />
                      </div>
                      {isPasswordProvider && (
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
                            {currentLang === "pt"
                              ? "Sua Senha Atual"
                              : "Your Current Password"}
                          </label>
                          <input
                            type="password"
                            value={emailPasswordInput}
                            onChange={(e) => setEmailPasswordInput(e.target.value)}
                            placeholder={
                              currentLang === "pt"
                                ? "Confirme sua senha..."
                                : "Confirm your password..."
                            }
                            className="w-full border border-gray-300 p-1.5 text-xs bg-white outline-none focus:border-blue-500"
                          />
                        </div>
                      )}
                      <div className="flex justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setShowEditEmail(false)}
                          className="px-3 py-1 text-xs font-bold border border-gray-300 bg-white hover:bg-gray-100 cursor-pointer"
                        >
                          {currentLang === "pt" ? "Cancelar" : "Cancel"}
                        </button>
                        <button
                          type="button"
                          disabled={savingEmail}
                          onClick={handleSaveRecoveryEmail}
                          className="px-3 py-1 text-xs font-bold border border-blue-700 bg-blue-600 text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                        >
                          {savingEmail
                            ? currentLang === "pt"
                              ? "Salvando..."
                              : "Saving..."
                            : currentLang === "pt"
                              ? "Salvar E-mail"
                              : "Save Email"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-gray-100">
                <h3 className="text-xs font-bold uppercase mb-2">
                  {currentLang === "pt" ? "Extras" : "Extras"}
                </h3>
                <div className="space-y-2">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold">
                    <input
                      type="checkbox"
                      checked={chatEnabled}
                      onChange={(e) => setChatEnabled(e.target.checked)}
                    />
                    {currentLang === "pt" ? "Ativar Chat" : "Enable Chat"}
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-bold">
                    <input
                      type="checkbox"
                      checked={experimentalModeEnabled}
                      onChange={(e) => setExperimentalModeEnabled(e.target.checked)}
                    />
                    {currentLang === "pt" ? "Ativar Modo Experimental" : "Enable Experimental Mode"}
                  </label>
                  {pwa && !pwa.isMobile && (
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-bold">
                      <input
                        type="checkbox"
                        checked={pwa.desktopAppShellPreferred}
                        onChange={(e) => pwa.setDesktopAppShellPreferred(e.target.checked)}
                      />
                      {currentLang === "pt"
                        ? "Modo App Desktop (Barra Lateral)"
                        : "Desktop App Layout (Left Sidebar)"}
                    </label>
                  )}
                  {pwa && (
                    <div className="pt-1 flex items-center gap-2">
                      {pwa.isInstalled || pwa.hasInstalledElsewhere ? (
                        <span className="inline-block bg-emerald-100 text-emerald-800 border border-emerald-300 px-2.5 py-1 rounded text-[11px] font-bold">
                          {currentLang === "pt" ? "App Brickla instalado (PWA)" : "Brickla App installed (PWA)"}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={pwa.openInstallPrompt}
                          className="px-3 py-1.5 bg-[#00a859] hover:bg-[#00944e] text-white text-xs font-bold rounded cursor-pointer"
                        >
                          {currentLang === "pt" ? "Instalar App Brickla (PWA)" : "Install Brickla App (PWA)"}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="pt-4 border-t border-gray-100">
                <h3 className="text-xs font-bold uppercase mb-2">
                  {currentLang === "pt" ? "Idioma (Beta)" : "Language (Beta)"}
                </h3>
                <div className="flex gap-2 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => updateLang("en")}
                    className={`px-3 py-1.5 border ${currentLang === "en" ? "bg-blue-100 border-blue-400 text-blue-800" : "bg-white border-gray-300"} shadow-sm rounded font-bold hover:bg-gray-50`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => updateLang("pt")}
                    className={`px-3 py-1.5 border ${currentLang === "pt" ? "bg-blue-100 border-blue-400 text-blue-800" : "bg-white border-gray-300"} shadow-sm rounded font-bold hover:bg-gray-50`}
                  >
                    Português (BR)
                  </button>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-classic bg-blue-600 text-white border-blue-800 disabled:opacity-50"
                >
                  {saving
                    ? currentLang === "pt"
                      ? "Salvando..."
                      : "Saving..."
                    : currentLang === "pt"
                      ? "Atualizar Configurações"
                      : "Update Settings"}
                </button>
              </div>

              <div className="pt-4 border-t border-gray-100 space-y-3">
                <h3 className="text-xs font-bold uppercase mb-2">
                  {currentLang === "pt" ? "Senha e Segurança" : "Password & Security"}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowChangePassword(!showChangePassword)}
                    className="btn-classic bg-white text-blue-600 border-blue-600 py-1.5 px-3 cursor-pointer hover:bg-blue-50 text-xs font-bold"
                  >
                    {currentLang === "pt" ? "Alterar Senha" : "Change Password"}
                  </button>
                  {!isUnder13 && (
                    <button
                      type="button"
                      onClick={handleResetPassword}
                      disabled={resetting}
                      className="btn-classic bg-blue-600 text-white border-blue-800 py-1.5 px-3 cursor-pointer hover:bg-blue-700 disabled:opacity-50 text-xs font-bold flex items-center gap-1.5 shadow-xs"
                    >
                      <Mail size={13} />
                      {resetting
                        ? currentLang === "pt"
                          ? "Enviando e-mail..."
                          : "Sending email..."
                        : currentLang === "pt"
                          ? "Redefinir Senha por E-mail"
                          : "Reset Password via Email"}
                    </button>
                  )}
                </div>

                {showChangePassword && (
                  <div className="bg-gray-50 border border-gray-300 p-3 rounded space-y-2.5 mt-2">
                    {isPasswordProvider && (
                      <div>
                        <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
                          {currentLang === "pt"
                            ? "Senha Atual"
                            : "Current Password"}
                        </label>
                        <input
                          type="password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          className="w-full border border-gray-300 p-1.5 text-xs bg-white outline-none focus:border-blue-500"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
                        {currentLang === "pt" ? "Nova Senha" : "New Password"}
                      </label>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full border border-gray-300 p-1.5 text-xs bg-white outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-bold uppercase text-gray-600 mb-1">
                        {currentLang === "pt"
                          ? "Confirmar Nova Senha"
                          : "Confirm New Password"}
                      </label>
                      <input
                        type="password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        className="w-full border border-gray-300 p-1.5 text-xs bg-white outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setShowChangePassword(false)}
                        className="px-3 py-1 text-xs font-bold border border-gray-300 bg-white hover:bg-gray-100 cursor-pointer"
                      >
                        {currentLang === "pt" ? "Cancelar" : "Cancel"}
                      </button>
                      <button
                        type="button"
                        disabled={changingPassword}
                        onClick={handleDirectPasswordChange}
                        className="px-3 py-1 text-xs font-bold border border-blue-700 bg-blue-600 text-white hover:bg-blue-700 cursor-pointer disabled:opacity-50"
                      >
                        {changingPassword
                          ? currentLang === "pt"
                            ? "Salvando..."
                            : "Saving..."
                          : currentLang === "pt"
                            ? "Salvar Nova Senha"
                            : "Save New Password"}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {success && (
              <p className="text-green-600 font-bold text-xs">{success}</p>
            )}
            {error && <p className="text-red-500 font-bold text-xs">{error}</p>}
          </form>
        </div>
      </div>

      <div className="classic-box border-red-200">
        <div className="classic-box-header bg-red-600">
          {currentLang === "pt" ? "Zona de Perigo" : "Danger Zone"}
        </div>
        <div className="classic-box-content p-4 bg-red-50">
          <p className="text-xs text-red-800 mb-4 font-bold">
            {currentLang === "pt"
              ? "Privacidade e Ações de Conta"
              : "Privacy and Account Actions"}
          </p>
          <button
            type="button"
            onClick={() => {
              setDeleteError("");
              setDeletePassword("");
              setShowDeleteModal(true);
            }}
            className="px-3 py-1.5 bg-red-600 hover:bg-red-700 text-white text-xs font-bold border border-red-800 shadow-xs cursor-pointer"
          >
            {currentLang === "pt" ? "Excluir Conta" : "Delete Account"}
          </button>
        </div>
      </div>

      {showDeleteModal && (
        <div className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-red-600 max-w-md w-full p-5 shadow-2xl space-y-4">
            <h3 className="text-sm font-black uppercase text-red-700 border-b border-gray-200 pb-2">
              {currentLang === "pt"
                ? "⚠️ Excluir Conta Permanentemente"
                : "⚠️ Permanently Delete Account"}
            </h3>
            <p className="text-xs text-gray-700 leading-relaxed">
              {currentLang === "pt"
                ? "Tem certeza de que deseja excluir sua conta permanentemente? Todos os seus dados de perfil, partes (P$) e inventário serão apagados e esta ação não poderá ser desfeita."
                : "Are you sure you want to permanently delete your account? All your profile data, Parts (P$), and inventory will be erased and this action cannot be undone."}
            </p>
            {isPasswordProvider && (
              <div className="space-y-1">
                <label className="block text-[10px] font-bold uppercase text-gray-600">
                  {currentLang === "pt"
                    ? "Confirme sua senha atual:"
                    : "Confirm your current password:"}
                </label>
                <input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder={
                    currentLang === "pt" ? "Sua senha..." : "Your password..."
                  }
                  className="w-full border border-gray-400 p-2 text-xs outline-none focus:border-red-600"
                />
              </div>
            )}
            {deleteError && (
              <p className="text-xs font-bold text-red-600">{deleteError}</p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => setShowDeleteModal(false)}
                className="px-4 py-1.5 text-xs font-bold bg-gray-100 hover:bg-gray-200 border border-gray-400 text-gray-800 cursor-pointer"
              >
                {currentLang === "pt" ? "Cancelar" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleDeleteAccount}
                className="px-4 py-1.5 text-xs font-bold bg-red-600 hover:bg-red-700 border border-red-800 text-white cursor-pointer disabled:opacity-50"
              >
                {deletingAccount
                  ? currentLang === "pt"
                    ? "Excluindo..."
                    : "Deleting..."
                  : currentLang === "pt"
                    ? "Confirmar Exclusão"
                    : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [globalSettings, setGlobalSettings] = useState<any>({
    maintenanceMode: false,
    registrationEnabled: true,
  });

  useEffect(() => {
    let unsubProfile: (() => void) | null = null;
    let unsubPrivateProfile: (() => void) | null = null;

    const unsubSettings = onSnapshot(
      doc(db, "settings", "global"),
      (docSnap) => {
        if (docSnap.exists()) {
          setGlobalSettings(docSnap.data());
        }
      },
      (err) => {
        console.error("Error listening to global settings:", err);
      },
    );

    const unsubAuth = onAuthStateChanged(auth, (u) => {
      // Cleanup previous profile subscriptions if they exist
      if (unsubProfile) {
        unsubProfile();
        unsubProfile = null;
      }
      if (unsubPrivateProfile) {
        unsubPrivateProfile();
        unsubPrivateProfile = null;
      }

      if (!u || u.isAnonymous) {
        setUser(null);
        setProfile(null);
        setLoading(false);
        return;
      }

      setUser(u);

      if (u) {
        const docRef = doc(db, "users", u.uid);
        const privateRef = doc(db, "users", u.uid, "private", "info");
        let cachedPrivate: { birthday?: string; gender?: any; email?: string } = {};

        unsubPrivateProfile = onSnapshot(
          privateRef,
          (privSnap) => {
            if (privSnap.exists()) {
              cachedPrivate = privSnap.data() as any;
              const isPrivUnder13 = isAccountUnder13(cachedPrivate.birthday);
              if (isPrivUnder13 && cachedPrivate.email !== undefined) {
                // Strictly purge email from private info if the account is under 13
                setDoc(privateRef, { email: deleteField() }, { merge: true }).catch(() => {});
              }
              setProfile((prev) =>
                prev
                  ? {
                      ...prev,
                      birthday: cachedPrivate.birthday ?? prev.birthday,
                      gender: cachedPrivate.gender ?? prev.gender,
                      email: isPrivUnder13 ? undefined : (cachedPrivate.email ?? prev.email),
                    }
                  : prev
              );
            }
          },
          () => {}
        );

        unsubProfile = onSnapshot(
          docRef,
          async (docSnap) => {
            if (docSnap.exists()) {
              const rawData = docSnap.data() as any;
              const userIsUnder13 = isAccountUnder13(cachedPrivate.birthday ?? rawData.birthday);
              const data = {
                ...rawData,
                birthday: cachedPrivate.birthday ?? rawData.birthday,
                gender: cachedPrivate.gender ?? rawData.gender,
                email: userIsUnder13
                  ? undefined
                  : (cachedPrivate.email ??
                    (!isNoEmailAddress(u.email) ? u.email || undefined : undefined)),
              } as UserProfile;
              setProfile(data);
              setLoading(false);

              // Keep Firebase Auth displayName synced with current Firestore displayName so old names are never shown
              if (data.displayName && u.displayName !== data.displayName) {
                updateProfile(u, { displayName: data.displayName }).catch(() => {});
              }

              // Purge any legacy unencrypted /auth_usernames records for this user so plaintext email never exists in auth_usernames
              getDoc(doc(db, "auth_usernames", u.uid))
                .then((lookupSnap) => {
                  if (lookupSnap.exists()) {
                    const lData = lookupSnap.data() as any;
                    if (lData?.email !== undefined || !lData?.cipher) {
                      deleteDoc(doc(db, "auth_usernames", u.uid)).catch(() => {});
                    }
                  }
                })
                .catch(() => {});
              if (data.displayName) {
                deleteDoc(doc(db, "auth_usernames", data.displayName.trim().toLowerCase())).catch(() => {});
              }

              // AUTO-MIGRATE PII: Remove legacy birthday/gender/email/lastLoginIp from public user document
              // and move the owner's own PII into their private subdocument (/users/{uid}/private/info).
              if (
                rawData.birthday !== undefined ||
                rawData.gender !== undefined ||
                rawData.email !== undefined ||
                rawData.lastLoginIp !== undefined
              ) {
                try {
                  const privatePayload: any = {};
                  if (rawData.birthday) privatePayload.birthday = rawData.birthday;
                  if (rawData.gender) privatePayload.gender = rawData.gender;
                  if (!userIsUnder13 && (rawData.email || u.email)) {
                    privatePayload.email = rawData.email || u.email;
                  }
                  if (Object.keys(privatePayload).length > 0) {
                    await setDoc(privateRef, privatePayload, { merge: true });
                  }
                  await updateDoc(docRef, {
                    birthday: deleteField(),
                    gender: deleteField(),
                    email: deleteField(),
                    lastLoginIp: deleteField(),
                  });
                } catch (migErr) {
                  console.warn("PII migration warning:", migErr);
                }
              }

              // If current user is an Admin, wipe any remaining legacy public PII fields from public user docs
              // (Admins cannot read or write /users/{uid}/private/info — only the account owner can!)
              const isStaffAdmin =
                rawData.isAdmin === true ||
                rawData.role === "co" ||
                rawData.role === "dev" ||
                rawData.role === "mod";
              if (isStaffAdmin && !(window as any).__brickla_pii_sanitized) {
                (window as any).__brickla_pii_sanitized = true;
                getDocs(collection(db, "users"))
                  .then(async (allSnap) => {
                    for (const uDoc of allSnap.docs) {
                      const uData = uDoc.data() as any;
                      if (
                        uData.birthday !== undefined ||
                        uData.gender !== undefined ||
                        uData.email !== undefined ||
                        uData.lastLoginIp !== undefined
                      ) {
                        try {
                          await updateDoc(doc(db, "users", uDoc.id), {
                            birthday: deleteField(),
                            gender: deleteField(),
                            email: deleteField(),
                            lastLoginIp: deleteField(),
                          });
                        } catch {}
                      }
                    }
                  })
                  .catch(() => {});
              }

              // AUTO-REPAIR: If sequentialId is a timestamp (indicating getNextId failed during signup),
              // attempt to obtain a real sequential ID now under owner authentication context.
              if (data.sequentialId && data.sequentialId > 1000000000) {
                console.log("Detecting timestamp sequentialId:", data.sequentialId, "Running auto-repair...");
                try {
                  const nextId = await getNextId("users");
                  if (nextId && nextId < 1000000000) {
                    await updateDoc(docRef, { sequentialId: nextId });
                    console.log("Profile sequentialId auto-repaired successfully to", nextId);
                  }
                } catch (err) {
                  console.error("Auto-repair of sequentialId failed:", err);
                }
              }
            } else {
              if ((window as any).__brickla_deleting_account) {
                return;
              }
              // Check if user is signing up with email/password (AuthPage handles it)
              // or if it's a social login (we should create it)
              const isEmailUser = u.providerData.some(
                (p) => p.providerId === "password",
              );
              if (!isEmailUser) {
                const nextUserId = await getNextId("users");
                const newProfile: UserProfile = {
                  uid: u.uid,
                  sequentialId: nextUserId,
                  displayName: u.displayName || "New User",
                  avatar: DEFAULT_AVATAR,
                  createdAt: new Date().toISOString(),
                  isAdmin: false,
                  parts: 0,
                  friends: [],
                  friendRequests: [],
                  inventory: [],
                };
                await setDoc(docRef, newProfile);
                await setDoc(
                  privateRef,
                  {
                    birthday: "2010-01-01",
                    email: u.email || "",
                  },
                  { merge: true }
                );
              } else {
                // For email users, we wait for AuthPage to create the profile
                // but we should set a timeout to stop loading if it never appears
                setTimeout(() => {
                  setLoading(false);
                }, 5000);
              }
            }
          },
          (err) => {
            console.error("Error listening to user profile:", err);
            setLoading(false);
          },
        );
      } else {
        setProfile(null);
        setLoading(false);
      }
    });

    return () => {
      unsubAuth();
      unsubSettings();
      if (unsubProfile) unsubProfile();
      if (unsubPrivateProfile) unsubPrivateProfile();
    };
  }, []);

  return (
    <Router>
      <CustomDialogs />
      <AppContent
        user={user}
        profile={profile}
        loading={loading}
        globalSettings={globalSettings}
      />
    </Router>
  );
}

function AppContent({ user, profile, loading, globalSettings }: any) {
  const location = useLocation();
  const { language } = useLanguage();
  const pwa = usePWAInstall();

  useEffect(() => {
    if (!user || !profile) return;
    const updateActivity = async () => {
      const status =
        location.pathname.startsWith("/games/") ||
        location.pathname.startsWith("/m/games/") ||
        location.pathname.startsWith("/play/") ||
        location.pathname.startsWith("/m/play/")
          ? "ingame"
          : "website";
      try {
        await updateDoc(doc(db, "users", user.uid), {
          lastActive: Date.now(),
          status: status,
        });
      } catch (e) {
        console.error("Heartbeat fail", e);
      }
    };
    updateActivity();
    const interval = setInterval(updateActivity, 60000);
    return () => clearInterval(interval);
  }, [user, profile?.uid, location.pathname]);

  // Check warnings (unacknowledged warnings)
  const activeWarning = profile?.warnings?.find((w: any) => !w.acknowledged);

  if (loading) {
    return <GameLoadingScreen isSiteLoading />;
  }

  // Check Bans or Active Warnings
  if (
    (profile?.bannedUntil && profile.bannedUntil === "permanent") ||
    (profile?.bannedUntil && new Date(profile.bannedUntil) > new Date()) ||
    activeWarning
  ) {
    return (
      <div className="min-h-screen bg-[#f0f0f0] flex items-center justify-center font-sans p-4 select-none">
        <BannedScreen profile={profile} activeWarning={activeWarning} />
      </div>
    );
  }

  // Check Maintenance
  const isStaffForMaintenance =
    profile?.isAdmin || profile?.role === "co" || profile?.role === "dev";
  if (globalSettings?.maintenanceMode && !isStaffForMaintenance) {
    return <MaintenanceScreen />;
  }

  const renderWarningsOverlay = () => {
    if (!profile?.warnings || !Array.isArray(profile.warnings)) return null;
    const activeWarning = profile.warnings.find((w: any) => !w.acknowledged);
    if (!activeWarning) return null;

    const handleAcknowledge = async () => {
      const updatedWarnings = profile.warnings.map((w: any) => {
        if (w.id === activeWarning.id) {
          return { ...w, acknowledged: true };
        }
        return w;
      });
      await updateDoc(doc(db, "users", profile.uid), {
        warnings: updatedWarnings,
      });
    };

    return (
      <div className="fixed inset-0 bg-black/75 flex items-center justify-center z-50 p-4 backdrop-blur-xs font-sans">
        <div className="bg-white border-2 border-amber-500 rounded max-w-md w-full shadow-2xl p-6 text-center space-y-4">
          <div className="flex justify-center text-amber-500">
            <AlertCircle size={48} className="animate-bounce" />
          </div>
          <h2 className="text-xl font-extrabold text-amber-800 uppercase tracking-tight">
            Official Warning Issued
          </h2>
          <p className="text-xs text-gray-700 font-bold">
            A staff member has issued an official warning on your account.
          </p>

          <div className="bg-amber-50 border border-amber-200 p-4 text-left rounded">
            <div className="text-[10px] uppercase font-black text-amber-700">
              Moderation Reason:
            </div>
            <div className="font-mono text-xs text-amber-900 mt-1 whitespace-pre-wrap font-bold bg-white p-2.5 border border-amber-200 rounded">
              {activeWarning.reason}
            </div>
            <div className="text-[9px] text-gray-500 mt-2 font-semibold">
              Issued by {activeWarning.issuedBy} on{" "}
              {new Date(activeWarning.date).toLocaleString()}
            </div>
          </div>

          <p className="text-[11px] text-gray-400 font-semibold italic">
            To continue playing on Brickla, you must read and acknowledge this
            notification. Active rules of conduct must be respected.
          </p>

          <button
            type="button"
            onClick={handleAcknowledge}
            className="w-full py-2 bg-amber-500 text-white font-extrabold uppercase rounded shadow hover:bg-amber-600 border border-amber-600 active:translate-y-px transition-all cursor-pointer text-xs"
          >
            I Acknowledge and will follow the rules
          </button>
        </div>
      </div>
    );
  };

  const isAdminPage = location.pathname.startsWith("/admin");
  const isPlayPage =
    location.pathname.startsWith("/play") ||
    location.pathname.startsWith("/m/play");
  const isMobileRoute =
    location.pathname === "/m" || location.pathname.startsWith("/m/");
  const useMobileShell =
    !isAdminPage &&
    !isPlayPage &&
    (isMobileRoute || (pwa.isMobile && pwa.isInstalled));
  const useDesktopAppShell =
    !isAdminPage &&
    !isPlayPage &&
    !useMobileShell &&
    !pwa.isMobile &&
    (pwa.isInstalled || pwa.desktopAppShellPreferred);

  const routesContent = (
    <>
      {!isAdminPage && !isPlayPage && !useMobileShell && !useDesktopAppShell && (
        <>
          {/* On mobile screens (< md), site notices appear at the very top of the site */}
          <div className="block md:hidden">
            <SiteBanners banners={globalSettings?.siteBanners} />
          </div>

          {/* Red Header (for desktop web classic mode) */}
          <Header user={user} profile={profile} />

          {/* On desktop screens (>= md), site notices appear directly underneath the red header */}
          <div className="hidden md:block">
            <SiteBanners banners={globalSettings?.siteBanners} />
          </div>
        </>
      )}
      {!isAdminPage && !isPlayPage && (useMobileShell || useDesktopAppShell) && (
        <SiteBanners banners={globalSettings?.siteBanners} />
      )}
      <main
        className={
          isAdminPage || isPlayPage
            ? "w-full h-screen"
            : useMobileShell
            ? "flex-1 w-full max-w-5xl mx-auto px-3 py-3"
            : useDesktopAppShell
            ? "flex-1 w-full px-6 py-5 bg-white min-h-[calc(100vh-48px)]"
            : "flex-1 w-full max-w-6xl mx-auto px-4 py-8"
        }
      >
        <Routes>
          {/* Mobile /m/ Routes (complete mirror of site routes inside MobileAppShell) */}
          <Route path="/m" element={<Navigate to="/m/home" replace />} />
          <Route path="/m/home" element={<MobileHomePage profile={profile} />} />
          <Route path="/m/default" element={<MobileHomePage profile={profile} />} />
          <Route path="/m/games" element={<MobileGamesPage />} />
          <Route
            path="/m/games/:id"
            element={<GameDetailPage user={user} profile={profile} />}
          />
          <Route
            path="/m/play/:id"
            element={<PlayPage user={user} profile={profile} />}
          />
          <Route
            path="/m/catalog"
            element={<CatalogPage profile={profile} />}
          />
          <Route
            path="/m/catalog/:id"
            element={<AssetDetailPage profile={profile} />}
          />
          <Route
            path="/m/parts"
            element={<CatalogPage profile={profile} />}
          />
          <Route
            path="/m/forum"
            element={<ForumPage user={user} profile={profile} />}
          />
          <Route
            path="/m/forun"
            element={<ForumPage user={user} profile={profile} />}
          />
          <Route
            path="/m/forum/thread/:id"
            element={<ThreadPage profile={profile} />}
          />
          <Route
            path="/m/forun/thread/:id"
            element={<ThreadPage profile={profile} />}
          />
          <Route
            path="/m/user"
            element={user ? <ProfilePage /> : <PeoplePage profile={profile} />}
          />
          <Route
            path="/m/users"
            element={user ? <ProfilePage /> : <PeoplePage profile={profile} />}
          />
          <Route path="/m/user/:id" element={<ProfilePage />} />
          <Route path="/m/users/:id" element={<ProfilePage />} />
          <Route path="/m/people" element={<PeoplePage profile={profile} />} />
          <Route path="/m/friends" element={<Navigate to="/m/people" replace />} />
          <Route path="/m/messages" element={<Navigate to="/m/people" replace />} />
          <Route path="/m/inventory" element={user ? <ProfilePage /> : <Navigate to="/m/login" replace />} />
          <Route path="/m/groups" element={<Navigate to="/m/home" replace />} />
          <Route path="/m/trade" element={<Navigate to="/m/catalog" replace />} />
          <Route
            path="/m/avatar"
            element={<AvatarEditorPage profile={profile} loading={loading} />}
          />
          <Route
            path="/m/create"
            element={<CreateAssetsPage profile={profile} />}
          />
          <Route path="/m/contests" element={<ContestsPage />} />
          <Route path="/m/blog" element={<BlogPage />} />
          <Route path="/m/browse" element={<BrowsePage />} />
          <Route path="/m/search" element={<UnderConstruction />} />
          <Route path="/m/help" element={<HelpPage />} />
          <Route path="/m/login" element={<AuthPage type="login" />} />
          <Route
            path="/m/signup"
            element={
              globalSettings?.registrationEnabled === false ? (
                <MaintenanceScreen />
              ) : (
                <AuthPage type="signup" />
              )
            }
          />
          <Route
            path="/m/bonus-round"
            element={<BonusRoundPage profile={profile} />}
          />
          <Route
            path="/m/settings"
            element={
              <SettingsPage
                user={user}
                profile={profile}
                pwa={{
                  isMobile: pwa.isMobile,
                  isInstalled: pwa.isInstalled,
                  hasInstalledElsewhere: pwa.hasInstalledElsewhere,
                  openInstallPrompt: pwa.openInstallPrompt,
                  desktopAppShellPreferred: pwa.desktopAppShellPreferred,
                  setDesktopAppShellPreferred: pwa.setDesktopAppShellPreferred,
                }}
              />
            }
          />
          <Route path="/m/privacy" element={<PrivacyPolicy />} />
          <Route path="/m/tos" element={<TermsOfService />} />
          <Route path="/m/about" element={<AboutUs />} />
          <Route path="/m/contact" element={<ContactUs />} />

          <Route
            path="/"
            element={
              useMobileShell ? (
                <MobileHomePage profile={profile} />
              ) : useDesktopAppShell ? (
                <GamesPage />
              ) : (
                <HomePage user={user} profile={profile} />
              )
            }
          />
          <Route
            path="/default"
            element={
              useMobileShell ? (
                <MobileHomePage profile={profile} />
              ) : user && profile ? (
                <MyBricklaPage user={user} profile={profile} />
              ) : (
                <HomePage user={user} profile={profile} />
              )
            }
          />
          <Route path="/games" element={<GamesPage />} />
          <Route
            path="/games/:id"
            element={<GameDetailPage user={user} profile={profile} />}
          />
          <Route path="/catalog" element={<CatalogPage profile={profile} />} />
          <Route
            path="/catalog/:id"
            element={<AssetDetailPage profile={profile} />}
          />
          <Route
            path="/avatar"
            element={<AvatarEditorPage profile={profile} loading={loading} />}
          />
          <Route path="/people" element={<PeoplePage profile={profile} />} />
          <Route
            path="/forum"
            element={<ForumPage user={user} profile={profile} />}
          />
          <Route
            path="/forum/thread/:id"
            element={<ThreadPage profile={profile} />}
          />
          <Route
            path="/create"
            element={<CreateAssetsPage profile={profile} />}
          />

          <Route path="/contests" element={<ContestsPage />} />
          <Route path="/blog" element={<BlogPage />} />
          <Route path="/browse" element={<BrowsePage />} />
          <Route path="/search" element={<UnderConstruction />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/user/:id" element={<ProfilePage />} />
          <Route path="/users/:id" element={<ProfilePage />} />
          <Route path="/login" element={<AuthPage type="login" />} />
          <Route
            path="/signup"
            element={
              globalSettings?.registrationEnabled === false ? (
                <MaintenanceScreen />
              ) : (
                <AuthPage type="signup" />
              )
            }
          />
          <Route
            path="/bonus-round"
            element={<BonusRoundPage profile={profile} />}
          />
          <Route
            path="/settings"
            element={
              <SettingsPage
                user={user}
                profile={profile}
                pwa={{
                  isMobile: pwa.isMobile,
                  isInstalled: pwa.isInstalled,
                  hasInstalledElsewhere: pwa.hasInstalledElsewhere,
                  openInstallPrompt: pwa.openInstallPrompt,
                  desktopAppShellPreferred: pwa.desktopAppShellPreferred,
                  setDesktopAppShellPreferred: pwa.setDesktopAppShellPreferred,
                }}
              />
            }
          />
          <Route
            path="/admin"
            element={
              <AdminPanel profile={profile} globalSettings={globalSettings} />
            }
          />
          <Route
            path="/play/:id"
            element={<PlayPage user={user} profile={profile} />}
          />
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="/tos" element={<TermsOfService />} />
          <Route path="/about" element={<AboutUs />} />
          <Route path="/contact" element={<ContactUs />} />
          <Route
            path="/m/*"
            element={<Navigate to="/m/home" replace />}
          />
          <Route
            path="*"
            element={
              useMobileShell ? (
                <MobileHomePage profile={profile} />
              ) : useDesktopAppShell ? (
                <GamesPage />
              ) : (
                <HomePage user={user} profile={profile} />
              )
            }
          />
        </Routes>
      </main>
      {!isAdminPage && !isPlayPage && !useMobileShell && !useDesktopAppShell && <AppFooter />}
    </>
  );

  return (
    <div
      className={
        isAdminPage
          ? "min-h-screen bg-[#f0f0f0] font-sans"
          : isPlayPage
          ? "min-h-screen font-sans"
          : "min-h-screen bg-white flex flex-col font-sans"
      }
    >
      {renderWarningsOverlay()}
      {useMobileShell ? (
        <MobileAppShell
          user={user}
          profile={profile}
          isInstalled={pwa.isInstalled || pwa.hasInstalledElsewhere}
          onOpenInstallPrompt={pwa.openInstallPrompt}
        >
          {routesContent}
        </MobileAppShell>
      ) : useDesktopAppShell ? (
        <DesktopAppShell
          user={user}
          profile={profile}
          isInstalled={pwa.isInstalled || pwa.hasInstalledElsewhere}
          onOpenInstallPrompt={pwa.openInstallPrompt}
          onExitAppShell={() => pwa.setDesktopAppShellPreferred(false)}
        >
          {routesContent}
        </DesktopAppShell>
      ) : (
        routesContent
      )}
      <PWAPrompts
        language={language}
        platform={pwa.platform}
        isMobile={pwa.isMobile}
        isInstalled={pwa.isInstalled || pwa.hasInstalledElsewhere}
        isOnline={pwa.isOnline}
        canPromptNative={pwa.canPromptNative}
        showMobilePrompt={pwa.showMobilePrompt}
        showDesktopCornerPrompt={pwa.showDesktopCornerPrompt}
        showManualGuideModal={pwa.showManualGuideModal}
        hidePrompts={isPlayPage || isAdminPage}
        onInstall={pwa.install}
        onDismissMobile={pwa.dismissMobilePrompt}
        onDismissDesktop={pwa.dismissDesktopPrompt}
        onCloseManualGuide={() => pwa.setShowManualGuideModal(false)}
      />
    </div>
  );
}
