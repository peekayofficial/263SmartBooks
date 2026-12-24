'use client';

import React, { useEffect, useState } from 'react';
import { Download, Monitor, Smartphone, Share2, PlusSquare, CheckCircle2, X } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __sb263DeferredPrompt?: BeforeInstallPromptEvent | null;
    __sb263AppInstalled?: boolean;
  }
}

type PlatformKind = 'ios' | 'android' | 'desktop';

function detectPlatform(): PlatformKind {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function downloadDesktopAppLauncher() {
  if (typeof window === 'undefined') return;
  const appUrl = `${window.location.origin}/`;
  const ua = navigator.userAgent || '';

  if (/Win/i.test(ua)) {
    // Windows standalone Chrome/Edge app-mode launcher (.cmd)
    const cmd = [
      '@echo off',
      `set "APP_URL=${appUrl}"`,
      'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
      '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app=%APP_URL%',
      '  exit /b',
      ')',
      'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
      '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app=%APP_URL%',
      '  exit /b',
      ')',
      'if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (',
      '  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app=%APP_URL%',
      '  exit /b',
      ')',
      'start "" "%APP_URL%"',
    ].join('\r\n');
    const blob = new Blob([cmd], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = '263smartbooks-App.cmd';
    a.click();
    URL.revokeObjectURL(url);
    return;
  }

  // Fallback Internet Shortcut (.url) for macOS / other desktops
  const shortcut = `[InternetShortcut]\nURL=${appUrl}\n`;
  const blob = new Blob([shortcut], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = '263smartbooks.url';
  a.click();
  URL.revokeObjectURL(url);
}

export function PwaInstallControl({
  variant = 'header',
}: {
  variant?: 'header' | 'toolbar' | 'mobile';
}) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [platform, setPlatform] = useState<PlatformKind>('desktop');
  const [showGuide, setShowGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let active = true;

    const syncFromGlobal = () => {
      if (!active) return;
      if (window.__sb263DeferredPrompt) {
        setDeferredPrompt(window.__sb263DeferredPrompt);
      }
      const nav = window.navigator as Navigator & { standalone?: boolean };
      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        Boolean(nav.standalone) ||
        Boolean(window.__sb263AppInstalled);
      setInstalled(isStandalone);
    };

    Promise.resolve().then(() => {
      if (!active) return;
      setPlatform(detectPlatform());
      syncFromGlobal();
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.__sb263DeferredPrompt = e as BeforeInstallPromptEvent;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const onAppInstalled = () => {
      window.__sb263DeferredPrompt = null;
      window.__sb263AppInstalled = true;
      setInstalled(true);
      setDeferredPrompt(null);
      setShowGuide(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('sb263-install-ready', syncFromGlobal);
    window.addEventListener('appinstalled', onAppInstalled);
    window.addEventListener('sb263-app-installed', onAppInstalled);

    return () => {
      active = false;
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('sb263-install-ready', syncFromGlobal);
      window.removeEventListener('appinstalled', onAppInstalled);
      window.removeEventListener('sb263-app-installed', onAppInstalled);
    };
  }, []);

  const triggerInstall = async () => {
    let promptEv = window.__sb263DeferredPrompt || deferredPrompt;

    // Wait briefly in case browser fires beforeinstallprompt right after SW activation
    if (!promptEv) {
      setInstalling(true);
      await new Promise((r) => setTimeout(r, 350));
      promptEv = window.__sb263DeferredPrompt || deferredPrompt;
      setInstalling(false);
    }

    if (promptEv) {
      setInstalling(true);
      try {
        await promptEv.prompt();
        const choice = await promptEv.userChoice;
        window.__sb263DeferredPrompt = null;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
          window.__sb263AppInstalled = true;
          setInstalled(true);
          setShowGuide(false);
          return;
        }
      } catch {
        // Fallback to manual install guide / desktop launcher if prompt failed
      } finally {
        setInstalling(false);
      }
    }

    // If desktop browser did not expose native beforeinstallprompt (e.g. embedded view, cooldown, or Safari),
    // immediately offer & trigger the direct Desktop App Launcher download or mobile instructions.
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'toolbar' ? (
        <button
          type="button"
          aria-label={installed ? 'App Installed' : 'Download / Install App'}
          onClick={() => void triggerInstall()}
          className={`group relative inline-flex items-center justify-center h-10 w-10 rounded-xl border transition-all duration-150 hover:-translate-y-0.5 hover:shadow-md ${
            installed
              ? 'text-emerald-600 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-400'
              : 'text-sky-600 bg-sky-50 border-sky-200 hover:bg-sky-600 hover:text-white hover:border-sky-600 dark:bg-sky-950/50 dark:border-sky-800 dark:text-sky-400'
          }`}
        >
          {installed ? (
            <CheckCircle2 className="h-5 w-5 shrink-0" strokeWidth={2.1} />
          ) : (
            <Download className="h-5 w-5 shrink-0" strokeWidth={2.1} />
          )}
          <span
            role="tooltip"
            className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-all duration-150 translate-y-1 group-hover:translate-y-0 absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2.5 py-1 rounded-md bg-white text-slate-900 border border-slate-300 dark:bg-slate-800 dark:text-white dark:border-slate-600 text-[11px] font-bold whitespace-nowrap shadow-xl z-50"
          >
            {installed ? 'App Installed' : installing ? 'Installing...' : 'Install App'}
            <span className="absolute top-full left-1/2 -translate-x-1/2 border-4 border-transparent border-t-white dark:border-t-slate-800" />
          </span>
        </button>
      ) : variant === 'mobile' ? (
        <button
          type="button"
          onClick={() => void triggerInstall()}
          className="w-full flex items-center gap-2.5 px-2.5 py-2.5 rounded text-xs font-bold bg-blue-600/20 text-blue-300 hover:bg-blue-600 hover:text-white border border-blue-700/50"
        >
          <Download className="h-4 w-4" />
          {installed ? 'App Installed' : installing ? 'Starting Install...' : 'Install App (Android / iPhone / Desktop)'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void triggerInstall()}
          title="Install 263smartbooks App on Android, iPhone & Desktop"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors shadow-xs ${
            installed
              ? 'bg-emerald-600/80 text-white'
              : 'bg-blue-600 hover:bg-blue-500 text-white'
          }`}
        >
          {installed ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">App Installed</span>
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" />
              <span>{installing ? 'Installing...' : 'Install App'}</span>
            </>
          )}
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4 no-print"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-[#0f172a] text-white flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold">
                <Download className="h-4 w-4 text-blue-400" />
                <span>Install 263smartbooks App</span>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1 rounded hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              {deferredPrompt ? (
                <button
                  type="button"
                  onClick={() => void triggerInstall()}
                  className="w-full py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-bold text-xs shadow-sm"
                >
                  Start App Installation Now
                </button>
              ) : platform === 'desktop' ? (
                <button
                  type="button"
                  onClick={() => {
                    downloadDesktopAppLauncher();
                    setShowGuide(false);
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs shadow-sm"
                >
                  <Download className="h-4 w-4" />
                  Download Desktop App Launcher
                </button>
              ) : null}

              <div
                className={`p-3 rounded-lg border ${
                  platform === 'android'
                    ? 'border-emerald-500 bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white mb-1">
                  <Smartphone className="h-4 w-4 text-emerald-600" /> Android (Phone / Tablet)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li>Open this site in <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong>.</li>
                  <li>Tap <strong>⋮ Menu</strong> (top right) → <strong>Install app</strong> / <strong>Add to Home screen</strong>.</li>
                  <li>Tap <strong>Install</strong> to add the <strong>263</strong> app to your phone.</li>
                </ol>
              </div>

              <div
                className={`p-3 rounded-lg border ${
                  platform === 'ios'
                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white mb-1">
                  <Smartphone className="h-4 w-4 text-blue-600" /> iPhone &amp; iPad (iOS Safari)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li>Open this site in <strong>Safari</strong> on your iPhone or iPad.</li>
                  <li className="inline-flex items-center gap-1 flex-wrap">
                    Tap <strong>Share</strong> <Share2 className="h-3.5 w-3.5 text-blue-600 inline" /> → <strong>Add to Home Screen</strong> <PlusSquare className="h-3.5 w-3.5 text-blue-600 inline" /> → <strong>Add</strong>.
                  </li>
                </ol>
              </div>

              <div
                className={`p-3 rounded-lg border ${
                  platform === 'desktop'
                    ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30'
                    : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white mb-1">
                  <Monitor className="h-4 w-4 text-indigo-600" /> Desktop (Windows / macOS)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li><strong>Chrome / Edge:</strong> Click the <strong>Install icon (⊕)</strong> in the address bar (or use the Desktop App Launcher button above).</li>
                  <li><strong>macOS Safari:</strong> Click <strong>File → Add to Dock…</strong> to install on your Mac.</li>
                </ol>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="px-4 py-1.5 rounded-lg bg-[#0f172a] text-white font-semibold"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
