import { useCallback, useEffect, useState } from 'react';
import { isLikelyMobileDevice } from '../../Engine/mobileTouchState';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type PWAPlatform = 'ios' | 'android' | 'windows' | 'desktop';

const STORAGE_MOBILE_DISMISSED_AT = 'brickla_pwa_mobile_dismissed_at';
const STORAGE_PC_DISMISSED_AT = 'brickla_pwa_pc_dismissed_at';
const STORAGE_PC_NEVER = 'brickla_pwa_pc_never';
const STORAGE_DESKTOP_APP_MODE = 'brickla_desktop_app_shell';
const STORAGE_PWA_INSTALLED_FLAG = 'brickla_pwa_installed';
const STORAGE_PWA_WINDOW_ACTIVE = 'brickla_pwa_window_active';

let wasStandaloneInThisWindow = false;

const MOBILE_COOLDOWN_MS = 1000 * 60 * 60 * 12; // 12h after pressing "Continuar no navegador"
const PC_COOLDOWN_MS = 1000 * 60 * 60 * 48; // 48h occasional corner reminder on PC

function detectPlatform(): PWAPlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const isIOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIOS) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/Windows|Win32|Win64|WOW64/i.test(ua)) return 'windows';
  return 'desktop';
}

function isInsideIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function readPersistedInstalledFlag(): boolean {
  try {
    return localStorage.getItem(STORAGE_PWA_INSTALLED_FLAG) === 'true';
  } catch {
    return false;
  }
}

function persistInstalledFlag(value: boolean) {
  try {
    if (value) {
      localStorage.setItem(STORAGE_PWA_INSTALLED_FLAG, 'true');
    } else {
      localStorage.removeItem(STORAGE_PWA_INSTALLED_FLAG);
    }
  } catch {}
}

function readPwaWindowSession(): boolean {
  if (wasStandaloneInThisWindow) return true;
  try {
    return sessionStorage.getItem(STORAGE_PWA_WINDOW_ACTIVE) === 'true';
  } catch {
    return false;
  }
}

function writePwaWindowSession(active: boolean) {
  wasStandaloneInThisWindow = active;
  try {
    if (active) {
      sessionStorage.setItem(STORAGE_PWA_WINDOW_ACTIVE, 'true');
    } else {
      sessionStorage.removeItem(STORAGE_PWA_WINDOW_ACTIVE);
    }
  } catch {}
}

function detectStandaloneWindow(): boolean {
  if (typeof window === 'undefined') return false;
  if (isInsideIframe()) return false;

  const nav = window.navigator as Navigator & { standalone?: boolean };
  const inBrowserTab = window.matchMedia?.('(display-mode: browser)')?.matches === true;

  // Clean up legacy session flag if present so normal tabs never stick in PWA mode
  try {
    sessionStorage.removeItem('brickla_pwa_session');
  } catch {}

  if (inBrowserTab && nav.standalone !== true && !document.referrer.startsWith('android-app://')) {
    writePwaWindowSession(false);
    return false;
  }

  const directStandaloneMatch =
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.matchMedia?.('(display-mode: window-controls-overlay)')?.matches ||
    window.matchMedia?.('(display-mode: minimal-ui)')?.matches ||
    nav.standalone === true ||
    document.referrer.startsWith('android-app://');

  if (directStandaloneMatch) {
    writePwaWindowSession(true);
    persistInstalledFlag(true);
    return true;
  }

  // When pressing F11 inside a desktop PWA window, Chromium switches `(display-mode: standalone)`
  // to `(display-mode: fullscreen)`. Keep the PWA shell active if this window started as a PWA.
  const inFullscreenMode = window.matchMedia?.('(display-mode: fullscreen)')?.matches === true;
  if (inFullscreenMode && !window.opener && readPwaWindowSession()) {
    persistInstalledFlag(true);
    return true;
  }

  return false;
}

export function isRunningInPwa(): boolean {
  return detectStandaloneWindow();
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandaloneWindow, setIsStandaloneWindow] = useState<boolean>(() => detectStandaloneWindow());
  const [hasInstalledElsewhere, setHasInstalledElsewhere] = useState<boolean>(() => readPersistedInstalledFlag());
  const [platform, setPlatform] = useState<PWAPlatform>(() => detectPlatform());
  const [isMobile, setIsMobile] = useState<boolean>(() => isLikelyMobileDevice());
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [showMobilePrompt, setShowMobilePrompt] = useState(false);
  const [showDesktopCornerPrompt, setShowDesktopCornerPrompt] = useState(false);
  const [showManualGuideModal, setShowManualGuideModal] = useState(false);
  const [desktopAppShellPreferred, setDesktopAppShellPreferredState] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_DESKTOP_APP_MODE) === 'true';
    } catch {
      return false;
    }
  });

  const isInstalled = isStandaloneWindow;

  useEffect(() => {
    const checkViewportAndPlatform = () => {
      setPlatform(detectPlatform());
      setIsMobile(isLikelyMobileDevice());
      const standalone = detectStandaloneWindow();
      setIsStandaloneWindow(standalone);
      if (standalone) {
        setHasInstalledElsewhere(true);
      }
    };

    checkViewportAndPlatform();
    window.addEventListener('resize', checkViewportAndPlatform);

    // Check getInstalledRelatedApps if supported (Chrome/Edge)
    const navAny = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string; url?: string }>>;
    };
    if (typeof navAny.getInstalledRelatedApps === 'function') {
      navAny
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            persistInstalledFlag(true);
            setHasInstalledElsewhere(true);
          }
        })
        .catch(() => {});
    }

    const mqlList = [
      window.matchMedia?.('(display-mode: browser)'),
      window.matchMedia?.('(display-mode: standalone)'),
      window.matchMedia?.('(display-mode: minimal-ui)'),
      window.matchMedia?.('(display-mode: fullscreen)'),
      window.matchMedia?.('(display-mode: window-controls-overlay)'),
    ].filter(Boolean) as MediaQueryList[];

    const onDisplayModeChange = () => {
      const standalone = detectStandaloneWindow();
      setIsStandaloneWindow(standalone);
      if (standalone) setHasInstalledElsewhere(true);
    };
    mqlList.forEach((mql) => mql.addEventListener?.('change', onDisplayModeChange));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      // Browser fired beforeinstallprompt -> app is NOT currently installed in this browser profile
      persistInstalledFlag(false);
      setHasInstalledElsewhere(false);
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      persistInstalledFlag(true);
      setHasInstalledElsewhere(true);
      setIsStandaloneWindow(detectStandaloneWindow());
      setDeferredPrompt(null);
      setShowMobilePrompt(false);
      setShowDesktopCornerPrompt(false);
      setShowManualGuideModal(false);
    };

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('resize', checkViewportAndPlatform);
      mqlList.forEach((mql) => mql.removeEventListener?.('change', onDisplayModeChange));
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Decide whether to show the immediate Mobile prompt OR occasional PC corner prompt
  useEffect(() => {
    // Never show install prompts when already inside the PWA, already installed, or inside an iframe preview
    if (isStandaloneWindow || hasInstalledElsewhere || isInsideIframe()) {
      setShowMobilePrompt(false);
      setShowDesktopCornerPrompt(false);
      return;
    }

    if (isMobile) {
      // On Android, wait for native prompt OR show on iOS/Android mobile browsers if not dismissed
      let dismissedAt = 0;
      try {
        dismissedAt = Number(localStorage.getItem(STORAGE_MOBILE_DISMISSED_AT) || '0');
      } catch {}
      if (!dismissedAt || Date.now() - dismissedAt > MOBILE_COOLDOWN_MS) {
        const timer = window.setTimeout(() => setShowMobilePrompt(true), 450);
        return () => window.clearTimeout(timer);
      }
      return;
    }

    // Desktop / Windows: ONLY show the occasional corner prompt when the browser actually offers
    // native PWA installation (`deferredPrompt` exists). Once installed, Chrome stops firing
    // `beforeinstallprompt`, so this guarantees it NEVER appears after downloading/installing!
    if (!deferredPrompt) {
      setShowDesktopCornerPrompt(false);
      return;
    }

    let never = false;
    let dismissedAt = 0;
    try {
      never = localStorage.getItem(STORAGE_PC_NEVER) === 'true';
      dismissedAt = Number(localStorage.getItem(STORAGE_PC_DISMISSED_AT) || '0');
    } catch {}

    if (never) return;

    if (!dismissedAt || Date.now() - dismissedAt > PC_COOLDOWN_MS) {
      const timer = window.setTimeout(() => {
        setShowDesktopCornerPrompt(true);
      }, 4500);
      return () => window.clearTimeout(timer);
    }
  }, [isStandaloneWindow, hasInstalledElsewhere, isMobile, deferredPrompt]);

  const install = useCallback(async (): Promise<'accepted' | 'dismissed' | 'manual'> => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt();
        const { outcome } = await deferredPrompt.userChoice;
        if (outcome === 'accepted') {
          persistInstalledFlag(true);
          setHasInstalledElsewhere(true);
          setDeferredPrompt(null);
          setShowMobilePrompt(false);
          setShowDesktopCornerPrompt(false);
        }
        return outcome;
      } catch {
        setShowManualGuideModal(true);
        return 'manual';
      }
    }
    setShowManualGuideModal(true);
    return 'manual';
  }, [deferredPrompt]);

  const dismissMobilePrompt = useCallback(() => {
    setShowMobilePrompt(false);
    try {
      localStorage.setItem(STORAGE_MOBILE_DISMISSED_AT, String(Date.now()));
    } catch {}
  }, []);

  const dismissDesktopPrompt = useCallback((neverAgain = false) => {
    setShowDesktopCornerPrompt(false);
    try {
      localStorage.setItem(STORAGE_PC_DISMISSED_AT, String(Date.now()));
      if (neverAgain) {
        localStorage.setItem(STORAGE_PC_NEVER, 'true');
      }
    } catch {}
  }, []);

  const openInstallPrompt = useCallback(() => {
    if (isMobile) {
      setShowMobilePrompt(true);
    } else if (deferredPrompt) {
      install();
    } else {
      setShowManualGuideModal(true);
    }
  }, [isMobile, deferredPrompt, install]);

  const setDesktopAppShellPreferred = useCallback((enabled: boolean) => {
    setDesktopAppShellPreferredState(enabled);
    try {
      localStorage.setItem(STORAGE_DESKTOP_APP_MODE, enabled ? 'true' : 'false');
    } catch {}
  }, []);

  return {
    platform,
    isMobile,
    isInstalled,
    hasInstalledElsewhere,
    isOnline,
    canPromptNative: Boolean(deferredPrompt),
    showMobilePrompt,
    showDesktopCornerPrompt,
    showManualGuideModal,
    setShowManualGuideModal,
    install,
    dismissMobilePrompt,
    dismissDesktopPrompt,
    openInstallPrompt,
    desktopAppShellPreferred,
    setDesktopAppShellPreferred,
  };
}
