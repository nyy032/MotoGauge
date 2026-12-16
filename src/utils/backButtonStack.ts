/**
 * Patch 2: Centralized LIFO Android hardware/gesture back-button overlay stack
 * and deterministic priority resolver:
 *   1. Close topmost open overlay/modal/drawer/confirm (retaining dirty-input confirmation)
 *   2. Navigate to 'dashboard' (Cockpit home) if currently on another tab (NEVER triggers interstitial)
 *   3. Exit app (`App.exitApp()`) when already on 'dashboard' with no open overlay
 */

type OverlayCloseHandler = () => void;

interface BackEntry {
  id: number;
  close: OverlayCloseHandler;
}

let nextId = 1;
const overlayStack: BackEntry[] = [];

export function registerBackOverlay(close: OverlayCloseHandler): () => void {
  const id = nextId++;
  overlayStack.push({ id, close });
  return () => {
    const idx = overlayStack.findIndex((e) => e.id === id);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
    }
  };
}

export function hasOpenBackOverlay(): boolean {
  return overlayStack.length > 0;
}

export function closeTopBackOverlay(): boolean {
  const top = overlayStack[overlayStack.length - 1];
  if (!top) return false;
  top.close();
  return true;
}

export function clearBackOverlayStackForTest(): void {
  overlayStack.length = 0;
}

export type AndroidBackActionResult = 'closed_overlay' | 'navigated_home' | 'exited_app';

export async function dispatchAndroidBackButton(params: {
  activeTab: 'dashboard' | 'garage' | 'fuel' | 'tour' | 'settings';
  navigateHome: () => Promise<void> | void;
  exitApp: () => Promise<void> | void;
}): Promise<AndroidBackActionResult> {
  if (closeTopBackOverlay()) {
    return 'closed_overlay';
  }
  if (params.activeTab !== 'dashboard') {
    await params.navigateHome();
    return 'navigated_home';
  }
  await params.exitApp();
  return 'exited_app';
}
