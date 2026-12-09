/**
 * Lightweight home-screen shortcut / install prompt helper.
 *
 * - Captures `beforeinstallprompt` at module level so UI buttons can trigger the
 *   native browser install dialog on demand.
 * - Detects whether the game is already running as an installed standalone app.
 * - Provides kid-friendly, plain-Chinese step-by-step instructions tailored to
 *   iOS Safari, WeChat/QQ built-in browsers, Android browsers, and desktop.
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type HomeScreenGuideKind =
  | 'ios_safari'
  | 'ios_other'
  | 'inapp_browser'
  | 'android_generic'
  | 'desktop_generic';

export interface PwaInstallState {
  isStandalone: boolean;
  canNativePrompt: boolean;
  guideKind: HomeScreenGuideKind;
  guideTitle: string;
  guideSteps: readonly string[];
  guideTip: string;
}

export type PwaInstallListener = (state: PwaInstallState) => void;

const listeners = new Set<PwaInstallListener>();

let initialized = false;
let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installedInSession = false;

function detectIsIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh in UA with multi-touch support.
  const platform = navigator.platform || '';
  const touchPoints = navigator.maxTouchPoints || 0;
  return platform === 'MacIntel' && touchPoints > 1;
}

function detectIsMobileUa(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger|QQ\//i.test(ua);
}

export function isStandaloneDisplayMode(): boolean {
  if (installedInSession) return true;
  if (typeof window === 'undefined') return false;

  if (typeof window.matchMedia === 'function') {
    try {
      if (
        window.matchMedia('(display-mode: standalone)').matches ||
        window.matchMedia('(display-mode: fullscreen)').matches
      ) {
        return true;
      }
    } catch {
      // Ignore malformed matchMedia polyfills.
    }
  }

  const nav = navigator as Navigator & { standalone?: boolean };
  if (nav && nav.standalone === true) {
    return true;
  }

  if (typeof document !== 'undefined' && document.referrer?.startsWith('android-app://')) {
    return true;
  }

  return false;
}

export function detectHomeScreenGuideKind(): HomeScreenGuideKind {
  if (typeof navigator === 'undefined') return 'desktop_generic';
  const ua = navigator.userAgent || '';
  const isIos = detectIsIos();

  if (/MicroMessenger|QQ\//i.test(ua)) {
    return 'inapp_browser';
  }

  if (isIos) {
    const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|Quark|UCBrowser|baiduboxapp/i.test(ua);
    const isSafari = /Safari/i.test(ua) && !isOtherIosBrowser;
    return isSafari ? 'ios_safari' : 'ios_other';
  }

  if (detectIsMobileUa()) {
    return 'android_generic';
  }

  return 'desktop_generic';
}

function getGuideCopy(kind: HomeScreenGuideKind): {
  guideTitle: string;
  guideSteps: readonly string[];
  guideTip: string;
} {
  switch (kind) {
    case 'ios_safari':
      return {
        guideTitle: '3 步存到苹果手机桌面',
        guideSteps: [
          '点击屏幕底部的「分享」向上箭头图标',
          '往下翻找到并点击「添加到主屏幕」',
          '点击右上角「添加」，桌面就会出现游戏图标',
        ],
        guideTip: '从桌面点图标打开，没有地址栏、全屏又清晰！',
      };
    case 'ios_other':
      return {
        guideTitle: '把游戏存到手机桌面',
        guideSteps: [
          '点击浏览器底部菜单里的「分享」图标（或用系统自带 Safari 打开本页）',
          '在菜单里找到并点击「添加到主屏幕」',
          '点击「添加」，以后点桌面图标就能直接开玩',
        ],
        guideTip: '用系统 Safari 添加到主屏幕，能直接全屏游玩哦！',
      };
    case 'inapp_browser':
      return {
        guideTitle: '存到桌面全屏畅玩',
        guideSteps: [
          '先点击右上角「···」，选择「在浏览器中打开」',
          '在系统浏览器里点底部菜单（≡ / ··· / 分享箭头）',
          '选择「添加到主屏幕」或「添加到桌面」即可',
        ],
        guideTip: '添加后直接点手机桌面图标进入，画面更大更清楚！',
      };
    case 'android_generic':
      return {
        guideTitle: '3 步存到手机桌面',
        guideSteps: [
          '点击浏览器底部或右上角菜单按钮（≡ 或 ···）',
          '在菜单或「工具」里选择「添加到桌面 / 添加到主屏幕」',
          '点「确认添加」，以后直接从手机桌面一键全屏开玩',
        ],
        guideTip: '从桌面打开会自动隐藏地址栏，横屏视野更大哦！',
      };
    case 'desktop_generic':
      return {
        guideTitle: '存成桌面快捷方式',
        guideSteps: [
          '点击浏览器地址栏右侧的安装图标，或点右上角菜单（···）',
          '选择「安装少年精灵王」或「创建快捷方式 / 添加到程序坞」',
          '确认后就能像独立客户端一样直接从桌面双击打开',
        ],
        guideTip: '随时秒开趣丸岛，不用再翻浏览器书签！',
      };
  }
}

export function getPwaInstallState(): PwaInstallState {
  const guideKind = detectHomeScreenGuideKind();
  const copy = getGuideCopy(guideKind);
  return {
    isStandalone: isStandaloneDisplayMode(),
    canNativePrompt: deferredPrompt !== null && !isStandaloneDisplayMode(),
    guideKind,
    ...copy,
  };
}

function notifyListeners(): void {
  const snap = getPwaInstallState();
  for (const listener of listeners) {
    try {
      listener(snap);
    } catch {
      // Keep other subscribers unaffected.
    }
  }
}

export function initPwaInstallCapture(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    installedInSession = true;
    notifyListeners();
  });

  if (typeof window.matchMedia === 'function') {
    try {
      const mql = window.matchMedia('(display-mode: standalone)');
      const onChange = () => notifyListeners();
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onChange);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(onChange);
      }
    } catch {
      // Ignore legacy matchMedia implementations.
    }
  }
}

export function subscribePwaInstall(listener: PwaInstallListener): () => void {
  initPwaInstallCapture();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function triggerNativeInstallPrompt(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (isStandaloneDisplayMode()) {
    deferredPrompt = null;
    notifyListeners();
    return 'accepted';
  }
  const promptEvt = deferredPrompt;
  if (!promptEvt) return 'unavailable';

  deferredPrompt = null;
  notifyListeners();

  try {
    await promptEvt.prompt();
    const choice = await promptEvt.userChoice;
    if (choice.outcome === 'accepted') {
      installedInSession = true;
      notifyListeners();
      return 'accepted';
    }
    return 'dismissed';
  } catch {
    return 'unavailable';
  }
}

// Start capturing immediately if loaded in a browser context.
initPwaInstallCapture();
