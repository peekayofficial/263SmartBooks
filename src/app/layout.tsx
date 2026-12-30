import type { Metadata, Viewport } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { AppProvider } from '@/components/AppContext';

const jakartaSans = Plus_Jakarta_Sans({
  variable: '--font-sans',
  subsets: ['latin'],
});

const jetbrainsMono = JetBrains_Mono({
  variable: '--font-mono',
  subsets: ['latin'],
});

export const metadata: Metadata = {
  title: '263smartbooks — 263 Accounts & POS Suite',
  applicationName: '263smartbooks',
  description:
    'Centralised double-entry accounting, multi-warehouse inventory, POS, multi-currency, and Zimbabwe statutory payroll platform.',
  manifest: '/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: '263smartbooks',
  },
  icons: {
    icon: [
      { url: '/favicon.ico?v=4', sizes: 'any', type: 'image/x-icon' },
      { url: '/icons/icon-192.png?v=4', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png?v=4', sizes: '512x512', type: 'image/png' },
    ],
    shortcut: [{ url: '/favicon.ico?v=4', type: 'image/x-icon' }],
    apple: [{ url: '/icons/apple-touch-icon.png?v=4', sizes: '180x180', type: 'image/png' }],
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#1d4ed8',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${jakartaSans.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                if (typeof window === 'undefined') return;
                window.__sb263DeferredPrompt = window.__sb263DeferredPrompt || null;
                window.addEventListener('beforeinstallprompt', function(e) {
                  e.preventDefault();
                  window.__sb263DeferredPrompt = e;
                  window.dispatchEvent(new Event('sb263-install-ready'));
                });
                window.addEventListener('appinstalled', function() {
                  window.__sb263DeferredPrompt = null;
                  window.__sb263AppInstalled = true;
                  window.dispatchEvent(new Event('sb263-app-installed'));
                });
                if ('serviceWorker' in navigator) {
                  var hadSwController = Boolean(navigator.serviceWorker.controller);
                  navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(function(reg) {
                    if (reg) {
                      reg.update().catch(function() {});
                    }
                  }).catch(function() {});
                  navigator.serviceWorker.addEventListener('controllerchange', function() {
                    if (hadSwController) {
                      window.dispatchEvent(new Event('sb263-sw-updated'));
                    }
                    hadSwController = true;
                  });
                }
              })();
            `,
          }}
        />
      </head>
      <body className="min-h-full flex flex-col">
        <AppProvider>{children}</AppProvider>
      </body>
    </html>
  );
}
