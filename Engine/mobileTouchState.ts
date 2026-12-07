export interface MobileTouchState {
  moveX: number; // -1 (left) .. +1 (right)
  moveY: number; // -1 (backward) .. +1 (forward)
  jump: boolean;
  isTouchActive: boolean;
}

export const mobileTouchState: MobileTouchState = {
  moveX: 0,
  moveY: 0,
  jump: false,
  isTouchActive: false,
};

export function resetMobileTouchState() {
  mobileTouchState.moveX = 0;
  mobileTouchState.moveY = 0;
  mobileTouchState.jump = false;
  mobileTouchState.isTouchActive = false;
}

export function isLikelyMobileDevice(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const ua = navigator.userAgent || '';
    const isMobileUA = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const isIPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    if (isMobileUA || isIPadOS) return true;

    const isWindowsDesktop = /Windows|Win32|Win64|WOW64/i.test(ua);
    const finePointer = window.matchMedia?.('(pointer: fine)')?.matches ?? false;
    if (isWindowsDesktop && finePointer) return false;

    const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
    const hasTouch = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const narrowScreen = window.innerWidth <= 900;
    return coarsePointer && hasTouch && narrowScreen;
  } catch {
    return false;
  }
}
