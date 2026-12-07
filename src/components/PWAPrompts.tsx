import React, { useEffect, useMemo, useState } from 'react';
import { Download, MoreVertical, PlusSquare, Share, WifiOff, X } from 'lucide-react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { PWAPlatform } from '../hooks/usePWAInstall';
import appConfig from '../config/appConfig';
import { db } from '../firebase';
import { Game } from '../types';
import { getGameThumbnail } from '../utils';

interface PWAPromptsProps {
  language: string;
  platform: PWAPlatform;
  isMobile: boolean;
  isInstalled: boolean;
  isOnline: boolean;
  canPromptNative: boolean;
  showMobilePrompt: boolean;
  showDesktopCornerPrompt: boolean;
  showManualGuideModal: boolean;
  hidePrompts?: boolean;
  onInstall: () => void;
  onDismissMobile: () => void;
  onDismissDesktop: (neverAgain?: boolean) => void;
  onCloseManualGuide: () => void;
}

const FALLBACK_COVERS = [
  appConfig.assets.defaultGameCovers[0],
  appConfig.assets.landingBackground,
  appConfig.assets.defaultGameCovers[1],
  appConfig.assets.defaultGameCovers[2],
  appConfig.assets.plainSky,
];

const FALLBACK_GRADIENTS = [
  'from-slate-800 to-slate-900',
  'from-blue-950 to-slate-900',
  'from-emerald-950 to-slate-900',
  'from-indigo-950 to-slate-900',
  'from-zinc-800 to-slate-900',
];

function shuffleArray<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function PWAPrompts({
  language,
  platform,
  isInstalled,
  isOnline,
  canPromptNative,
  showMobilePrompt,
  showDesktopCornerPrompt,
  showManualGuideModal,
  hidePrompts = false,
  onInstall,
  onDismissMobile,
  onDismissDesktop,
  onCloseManualGuide,
}: PWAPromptsProps) {
  const isPt = language === 'pt';
  const [showMobileGuide, setShowMobileGuide] = useState(false);
  const [gameCovers, setGameCovers] = useState<string[]>([]);

  useEffect(() => {
    if (!showMobilePrompt || hidePrompts || isInstalled) return;
    let cancelled = false;

    (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'games'), limit(35)));
        const covers = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as Game))
          .filter((g) => !(g as any).isModerated)
          .map((g) => getGameThumbnail(g.thumbnail, g.sequentialId || g.id))
          .filter((url): url is string => Boolean(url && url.trim()));

        const uniqueCovers = Array.from(new Set(covers));
        if (!cancelled && uniqueCovers.length > 0) {
          setGameCovers(shuffleArray(uniqueCovers));
        }
      } catch {
        // Offline or blocked: keep fallback covers cleanly
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [showMobilePrompt, hidePrompts, isInstalled]);

  const mosaicTiles = useMemo(() => {
    const pool =
      gameCovers.length > 0
        ? shuffleArray([...gameCovers, ...FALLBACK_COVERS])
        : shuffleArray(FALLBACK_COVERS);
    const totalTiles = 15;
    return Array.from({ length: totalTiles }, (_, idx) => ({
      src: pool[idx % pool.length],
      bg: FALLBACK_GRADIENTS[idx % FALLBACK_GRADIENTS.length],
    }));
  }, [gameCovers]);

  const mobilePlatformLabel =
    platform === 'ios'
      ? isPt
        ? 'Brickla para iOS'
        : 'Brickla for iOS'
      : platform === 'android'
        ? isPt
          ? 'Brickla para Android'
          : 'Brickla for Android'
        : 'Brickla Mobile';

  const handleMobilePrimaryClick = () => {
    if (canPromptNative) {
      onInstall();
      return;
    }
    setShowMobileGuide((prev) => !prev);
  };

  const handleMobileDismiss = () => {
    setShowMobileGuide(false);
    onDismissMobile();
  };

  return (
    <>
      {/* Offline banner indicator */}
      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-3 left-3 z-[2500] flex items-center gap-2 bg-amber-900/95 text-amber-100 border border-amber-500 px-3 py-1.5 rounded-lg shadow-lg text-xs font-bold select-none"
        >
          <WifiOff size={14} className="shrink-0 text-amber-300" />
          <span>
            {isPt
              ? 'Sem conexão — alguns recursos podem estar indisponíveis'
              : 'You are offline — some features may be unavailable'}
          </span>
        </div>
      )}

      {/* Mobile Full-Screen App Splash Prompt */}
      {!hidePrompts && !isInstalled && showMobilePrompt && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isPt ? 'Abrir no aplicativo Brickla' : 'Open in Brickla App'}
          className="fixed inset-0 z-[2600] bg-[#0b0d13] text-white flex flex-col justify-between overflow-hidden select-none font-sans"
          style={{
            paddingTop: 'max(1.75rem, env(safe-area-inset-top, 0px))',
            paddingBottom: 'max(1.5rem, env(safe-area-inset-bottom, 0px))',
          }}
        >
          {/* Tilted random game thumbnail mosaic backdrop */}
          <div className="absolute inset-0 pointer-events-none overflow-hidden" aria-hidden="true">
            <div className="absolute -inset-24 grid grid-cols-3 gap-3 -rotate-[13deg] opacity-45">
              {mosaicTiles.map((tile, idx) => (
                <div
                  key={`${tile.src}-${idx}`}
                  className={`aspect-square rounded-2xl overflow-hidden bg-gradient-to-br ${tile.bg}`}
                >
                  <img
                    src={tile.src}
                    alt=""
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                    className="w-full h-full object-cover"
                  />
                </div>
              ))}
            </div>
            <div className="absolute inset-0 bg-gradient-to-b from-[#0b0d13]/85 via-[#0b0d13]/72 to-[#0b0d13]/95" />
          </div>

          {/* Top brand header & subtitle */}
          <div className="relative z-10 w-full max-w-sm mx-auto px-6">
            <div className="flex items-center justify-center">
              <span className="text-[36px] leading-none font-black tracking-tight text-white uppercase">
                BRICKLA
              </span>
            </div>
            <p className="mt-4 text-[15px] leading-snug font-bold text-white/95">
              {isPt
                ? 'Explore o Brickla em nosso aplicativo para dispositivos móveis!'
                : 'Explore Brickla in our mobile application!'}
            </p>
          </div>

          {/* Center circular app badge + platform title (flat, zero neon) */}
          <div className="relative z-10 flex flex-col items-center justify-center text-center px-6 my-auto">
            <div className="w-24 h-24 rounded-full overflow-hidden flex items-center justify-center">
              <img
                src="/pwa-192x192.png"
                alt="Brickla"
                className="w-full h-full object-contain"
              />
            </div>
            <h2 className="mt-4 text-lg font-extrabold tracking-tight text-white">
              {mobilePlatformLabel}
            </h2>
          </div>

          {/* Bottom thumb-zone actions (uniform across iOS & Android) */}
          <div className="relative z-10 w-full max-w-sm mx-auto px-6 flex flex-col items-center gap-2.5">
            {showMobileGuide && (
              <div className="w-full mb-1.5 bg-[#161a24]/95 border border-white/15 rounded-2xl p-4 space-y-2.5 text-xs text-white">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-sm text-white">
                    {platform === 'ios'
                      ? isPt
                        ? 'Instalar no iPhone / iPad'
                        : 'Install on iPhone / iPad'
                      : isPt
                        ? 'Instalar no Android'
                        : 'Install on Android'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setShowMobileGuide(false)}
                    className="w-7 h-7 rounded-lg flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
                    aria-label={isPt ? 'Fechar' : 'Close'}
                  >
                    <X size={15} />
                  </button>
                </div>

                {platform === 'ios' ? (
                  <div className="space-y-2 text-white/90 leading-relaxed">
                    <div className="flex items-center gap-2.5">
                      <Share size={15} className="text-[#7da2ff] shrink-0" />
                      <span>
                        {isPt
                          ? '1. Toque em Compartilhar na barra do Safari.'
                          : '1. Tap the Share button in Safari.'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <PlusSquare size={15} className="text-[#7da2ff] shrink-0" />
                      <span>
                        {isPt
                          ? '2. Escolha "Adicionar à Tela de Início".'
                          : '2. Select "Add to Home Screen".'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 text-white/90 leading-relaxed">
                    <div className="flex items-center gap-2.5">
                      <MoreVertical size={15} className="text-[#7da2ff] shrink-0" />
                      <span>
                        {isPt
                          ? '1. Toque no menu ⋮ no canto superior do navegador.'
                          : '1. Tap the ⋮ menu in the browser corner.'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Download size={15} className="text-[#7da2ff] shrink-0" />
                      <span>
                        {isPt
                          ? '2. Toque em "Instalar aplicativo" ou "Adicionar à tela inicial".'
                          : '2. Tap "Install app" or "Add to Home screen".'}
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={handleMobilePrimaryClick}
              className="w-full min-h-[48px] px-6 py-3 rounded-lg bg-[#335fff] hover:bg-[#2751eb] active:opacity-90 text-white font-bold text-[15px] transition-colors cursor-pointer flex items-center justify-center whitespace-nowrap"
            >
              {isPt ? 'Continuar no aplicativo' : 'Continue in app'}
            </button>

            <button
              type="button"
              onClick={handleMobileDismiss}
              className="min-h-[44px] px-4 inline-flex items-center justify-center text-[15px] font-bold text-white underline underline-offset-4 decoration-2 hover:text-white/80 active:opacity-75 cursor-pointer transition-opacity whitespace-nowrap"
            >
              {isPt ? 'Continuar no navegador' : 'Continue in browser'}
            </button>
          </div>
        </div>
      )}

      {/* PC / Desktop Modern Floating Corner Card */}
      {!hidePrompts && !isInstalled && showDesktopCornerPrompt && (
        <div
          className="fixed bottom-5 right-5 z-[2400] w-[360px] max-w-[calc(100vw-2rem)] bg-white/95 backdrop-blur-md text-slate-900 rounded-2xl border border-slate-200/90 shadow-[0_20px_50px_-12px_rgba(15,23,42,0.22)] p-4 select-none font-sans animate-fadeIn"
          role="dialog"
          aria-label={isPt ? 'Instalar Brickla para Desktop' : 'Install Brickla Desktop App'}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-xl bg-slate-100 border border-slate-200/80 p-1.5 shrink-0 flex items-center justify-center">
                <img src="/pwa-192x192.png" alt="Brickla" className="w-full h-full object-contain" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-slate-900 truncate">
                  {platform === 'windows'
                    ? isPt
                      ? 'Brickla para Windows'
                      : 'Brickla for Windows'
                    : isPt
                      ? 'Brickla para Desktop'
                      : 'Brickla Desktop'}
                </h3>
                <p className="text-xs text-slate-500 font-medium truncate">
                  {isPt ? 'Aplicativo dedicado · Acesso rápido' : 'Standalone app · Quick launch'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onDismissDesktop(false)}
              className="w-8 h-8 -mt-1 -mr-1 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
              aria-label={isPt ? 'Fechar' : 'Close'}
            >
              <X size={16} />
            </button>
          </div>

          <p className="mt-3 text-[13px] leading-relaxed text-slate-600">
            {isPt
              ? 'Instale o Brickla no seu computador para abrir direto da área de trabalho com interface dedicada de aplicativo.'
              : 'Install Brickla on your computer to launch straight from your desktop with a clean app interface.'}
          </p>

          <div className="mt-4 flex items-center gap-2">
            <button
              type="button"
              onClick={onInstall}
              className="flex-1 min-h-[40px] py-2 px-4 bg-[#00a859] hover:bg-[#00944e] active:scale-[0.985] text-white text-xs font-bold rounded-xl shadow-xs flex items-center justify-center gap-2 cursor-pointer transition-all whitespace-nowrap"
            >
              <Download size={15} />
              <span>{isPt ? 'Instalar app' : 'Install app'}</span>
            </button>
            <button
              type="button"
              onClick={() => onDismissDesktop(false)}
              className="min-h-[40px] py-2 px-3.5 bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs font-semibold rounded-xl cursor-pointer transition-colors whitespace-nowrap"
            >
              {isPt ? 'Agora não' : 'Not now'}
            </button>
          </div>

          <div className="mt-3 pt-2.5 border-t border-slate-100 flex justify-end">
            <button
              type="button"
              onClick={() => onDismissDesktop(true)}
              className="text-[11px] font-medium text-slate-400 hover:text-slate-600 transition-colors cursor-pointer"
            >
              {isPt ? 'Não mostrar novamente' : "Don't show again"}
            </button>
          </div>
        </div>
      )}

      {/* Manual Install Guide Modal (fallback when browser doesn't expose native beforeinstallprompt yet) */}
      {showManualGuideModal && (
        <div className="fixed inset-0 z-[2700] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4 select-none font-sans">
          <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2.5">
                <img src="/pwa-192x192.png" alt="Brickla" className="w-7 h-7 object-contain" />
                <h3 className="text-sm font-bold text-slate-900">
                  {isPt ? 'Instalar Brickla (App)' : 'Install Brickla (App)'}
                </h3>
              </div>
              <button
                type="button"
                onClick={onCloseManualGuide}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            {platform === 'ios' ? (
              <div className="text-xs text-slate-700 space-y-2.5 leading-relaxed">
                <p className="font-bold text-slate-900">
                  {isPt ? 'No Safari (iPhone / iPad):' : 'On Safari (iPhone / iPad):'}
                </p>
                <div className="flex items-center gap-2.5">
                  <Share size={15} className="text-[#335fff] shrink-0" />
                  <span>
                    {isPt
                      ? '1. Toque no botão Compartilhar na barra do Safari.'
                      : '1. Tap the Share button in the Safari toolbar.'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <PlusSquare size={15} className="text-[#335fff] shrink-0" />
                  <span>
                    {isPt
                      ? '2. Selecione "Adicionar à Tela de Início".'
                      : '2. Select "Add to Home Screen".'}
                  </span>
                </div>
              </div>
            ) : platform === 'android' ? (
              <div className="text-xs text-slate-700 space-y-2.5 leading-relaxed">
                <p className="font-bold text-slate-900">
                  {isPt ? 'No Chrome / Edge (Android):' : 'On Chrome / Edge (Android):'}
                </p>
                <div className="flex items-center gap-2.5">
                  <MoreVertical size={15} className="text-[#335fff] shrink-0" />
                  <span>
                    {isPt
                      ? '1. Toque no menu ⋮ no canto superior do navegador.'
                      : '1. Tap the ⋮ menu in the browser corner.'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Download size={15} className="text-[#335fff] shrink-0" />
                  <span>
                    {isPt
                      ? '2. Selecione "Instalar aplicativo" ou "Adicionar à tela inicial".'
                      : '2. Select "Install app" or "Add to Home screen".'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-700 space-y-2.5 leading-relaxed">
                <p className="font-bold text-slate-900">
                  {isPt ? 'No Windows / PC (Chrome ou Edge):' : 'On Windows / PC (Chrome or Edge):'}
                </p>
                <p>
                  1.{' '}
                  {isPt
                    ? 'Clique no ícone de instalação (computador com seta) na barra de endereços do navegador.'
                    : 'Click the install icon in your browser address bar.'}
                </p>
                <p>
                  2.{' '}
                  {isPt
                    ? 'Ou abra o menu ⋮ / ⋯ -> "Salvar e compartilhar" / "Aplicativos" -> "Instalar este site como app".'
                    : 'Or open menu ⋮ / ⋯ -> "Apps" -> "Install this site as an app".'}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={onCloseManualGuide}
              className="w-full min-h-[40px] py-2 px-4 bg-[#335fff] hover:bg-[#2751eb] text-white text-xs font-bold rounded-xl cursor-pointer transition-colors"
            >
              {isPt ? 'Entendi' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
