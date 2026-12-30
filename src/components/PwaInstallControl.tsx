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

function triggerFileDownload(href: string, filename: string) {
  if (typeof window === 'undefined') return;
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

function startDesktopInstallerDownload() {
  const os = detectDesktopOs();
  triggerFileDownload(
    `/api/install/desktop?os=${os}`,
    os === 'mac'
      ? 'Install-263smartbooks.command'
      : os === 'linux'
        ? 'Install-263smartbooks.sh'
        : 'Install-263smartbooks.cmd'
  );
}

function startAndroidApkDownload() {
  triggerFileDownload('/api/install/android', '263smartbooks.apk');
}

function startIosProfileDownload() {
  if (typeof window === 'undefined') return;
  // Open inline configuration profile without a.download so iOS hands it to Settings installer
  window.open('/api/install/ios', '_self');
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
  const [downloadStarted, setDownloadStarted] = useState<PlatformKind | null>(null);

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
    const detected = detectPlatform();
    setPlatform(detected);

    if (!promptEv && detected !== 'ios') {
      setInstalling(true);
      await new Promise((r) => setTimeout(r, 250));
      promptEv = window.__sb263DeferredPrompt || deferredPrompt;
      setInstalling(false);
    }

    if (promptEv && detected !== 'ios') {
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
        // Fallback to direct installer modal below
      } finally {
        setInstalling(false);
      }
    }

    // For Desktop & Android (without PWA prompt), start direct download automatically;
    // on iOS show the modal with both instant Home Screen install AND Profile download so any iOS browser works error-free.
    if (detected === 'android') {
      startAndroidApkDownload();
      setDownloadStarted('android');
    } else if (detected === 'desktop') {
      startDesktopInstallerDownload();
      setDownloadStarted('desktop');
    } else {
      setDownloadStarted(null);
    }

    setShowGuide(true);
  };

  return (
    <>
      {variant === 'toolbar' ? (
        <button
          type="button"
          aria-label={installed ? 'Installed' : 'Install App'}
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
            {installed ? 'Installed' : installing ? 'Installing...' : 'Install'}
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
          {installed ? 'App Installed' : installing ? 'Starting...' : 'Download / Install App'}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void triggerInstall()}
          title="Download 263smartbooks App"
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors shadow-xs ${
            installed
              ? 'bg-emerald-600/80 text-white'
              : 'bg-blue-600 hover:bg-blue-500 text-white'
          }`}
        >
          {installed ? (
            <>
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Installed</span>
            </>
          ) : (
            <>
              <Download className="h-3.5 w-3.5" />
              <span>{installing ? 'Starting...' : 'Install'}</span>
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
                  <span>Install 263smartbooks</span>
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
                {downloadStarted === 'android' && (
                  <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100">
                    <strong>Downloading 263smartbooks.apk</strong> — open it once downloaded to install.
                  </div>
                )}
                {downloadStarted === 'ios' && (
                  <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-100">
                    Tap <strong>Allow</strong>, then open <strong>Settings → Profile Downloaded → Install</strong>.
                  </div>
                )}
                {downloadStarted === 'desktop' && (
                  <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-800 text-blue-900 dark:text-blue-100">
                    Run <code className="font-mono-num font-bold">Install-263smartbooks</code> from Downloads.
                  </div>
                )}

                {platform === 'ios' && (
                  <div className="p-3 rounded-xl bg-blue-50/90 dark:bg-blue-950/40 border border-blue-300 dark:border-blue-800 space-y-1.5">
                    <div className="font-bold text-blue-900 dark:text-blue-100">
                      iPhone &amp; iPad Quick Install
                    </div>
                    <div className="text-slate-700 dark:text-slate-200 flex items-center gap-1 flex-wrap">
                      1. Tap <Share2 className="h-3.5 w-3.5 text-blue-600 inline" /> <strong>Share</strong> →{' '}
                      <PlusSquare className="h-3.5 w-3.5 text-blue-600 inline" /> <strong>Add to Home Screen</strong> →{' '}
                      <strong>Add</strong>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      2. Or tap <strong>iPhone / iPad App Profile</strong> below → <strong>Allow</strong> → Settings → Install.
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      startAndroidApkDownload();
                      setDownloadStarted('android');
                    }}
                    className={`w-full inline-flex items-center justify-between px-3.5 py-2.5 rounded-xl border font-bold transition-colors ${
                      platform === 'android'
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-emerald-500'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Smartphone className="h-4 w-4" /> Android APK (263smartbooks.apk)
                    </span>
                    <Download className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      startIosProfileDownload();
                      setDownloadStarted('ios');
                    }}
                    className={`w-full inline-flex items-center justify-between px-3.5 py-2.5 rounded-xl border font-bold transition-colors ${
                      platform === 'ios'
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-500'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Smartphone className="h-4 w-4" /> iPhone / iPad App Profile
                    </span>
                    <Download className="h-4 w-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      startDesktopInstallerDownload();
                      setDownloadStarted('desktop');
                    }}
                    className={`w-full inline-flex items-center justify-between px-3.5 py-2.5 rounded-xl border font-bold transition-colors ${
                      platform === 'desktop'
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:border-blue-500'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Monitor className="h-4 w-4" /> Windows / Mac / Linux
                    </span>
                    <Download className="h-4 w-4" />
                  </button>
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
