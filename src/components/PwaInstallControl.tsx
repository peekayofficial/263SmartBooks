'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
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
type DesktopOs = 'windows' | 'mac' | 'linux';

function detectPlatform(): PlatformKind {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

function detectDesktopOs(): DesktopOs {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = navigator.userAgent || '';
  if (/Mac/i.test(ua)) return 'mac';
  if (/Linux/i.test(ua)) return 'linux';
  return 'windows';
}

function startDesktopInstallerDownload() {
  if (typeof window === 'undefined') return;
  const os = detectDesktopOs();
  const a = document.createElement('a');
  a.href = `/api/install/desktop?os=${os}`;
  a.download =
    os === 'mac'
      ? 'Install-263smartbooks.command'
      : os === 'linux'
        ? 'Install-263smartbooks.sh'
        : 'Install-263smartbooks.cmd';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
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
  const [downloadStarted, setDownloadStarted] = useState(false);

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

    // Give Chromium a brief tick if clicked right as Service Worker activates
    if (!promptEv) {
      setInstalling(true);
      await new Promise((r) => setTimeout(r, 300));
      promptEv = window.__sb263DeferredPrompt || deferredPrompt;
      setInstalling(false);
    }

    // 1. Native PWA Install (Android Chrome/Edge + Windows/macOS Chrome/Edge)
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
        // Continue to direct installer download fallback below
      } finally {
        setInstalling(false);
      }
    }

    // Always trigger native install when supported on any OS/device (Android, Tablet, Desktop),
    // and offer OS-appropriate installer/Home Screen steps if browser restricts auto-prompt (e.g. iOS Safari).
    const detected = detectPlatform();
    if (detected === 'desktop') {
      startDesktopInstallerDownload();
      setDownloadStarted(true);
    }

    // Show universal install guide across all devices (Phone, Tablet, Android, iPhone, Windows, Mac)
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

      {showGuide &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[9999] bg-slate-950/75 flex items-center justify-center p-4 no-print"
            onClick={() => setShowGuide(false)}
          >
            <div
              className="w-full max-w-md bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 rounded-xl border border-slate-300 dark:border-slate-700 shadow-2xl overflow-hidden text-xs max-h-[90vh] overflow-y-auto"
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
              {downloadStarted && (
                <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-100">
                  <strong>Download started:</strong> Double-click{' '}
                  <code className="font-mono-num font-bold">Install-263smartbooks</code> in your
                  Downloads bar to add the <strong>263smartbooks</strong> app shortcut with the{' '}
                  <strong>263 logo</strong> onto your Desktop &amp; Start Menu and open it in app mode.
                </div>
              )}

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
                    startDesktopInstallerDownload();
                    setDownloadStarted(true);
                  }}
                  className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-bold text-xs shadow-sm"
                >
                  <Download className="h-4 w-4" />
                  Download Desktop Installer Again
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
                  <Smartphone className="h-4 w-4 text-emerald-600" /> Android (Any Phone or Tablet)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li>Works on Chrome, Edge, Samsung Internet, Opera &amp; Brave on any Android phone or tablet.</li>
                  <li>Tap <strong>Start App Installation</strong> above, or tap browser <strong>⋮ Menu → Install app / Add to Home screen</strong>.</li>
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
                  <Smartphone className="h-4 w-4 text-blue-600" /> Apple iPhone &amp; iPad (Any iOS Device)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li>Open in <strong>Safari</strong> (or Chrome on iOS 16.4+) on any iPhone or iPad.</li>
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
                  <Monitor className="h-4 w-4 text-indigo-600" /> Any Computer / Laptop (Windows, macOS, Linux)
                </div>
                <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
                  <li>Install on <strong>any</strong> Windows, Mac, or Linux machine: run the downloaded installer or click <strong>⊕</strong> in your browser address bar.</li>
                  <li><strong>macOS Safari:</strong> Click <strong>File → Add to Dock…</strong> for native app mode.</li>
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
          </div>,
          document.body
        )}
    </>
  );
}
