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

const SITE_URL = 'https://www.263smartbooks.co.zw';

const SOFTWARE_STRUCTURED_DATA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      name: '263 Smartbooks',
      url: SITE_URL,
      logo: `${SITE_URL}/icons/icon-512.png?v=4`,
      email: '263smartbooks@gmail.com',
      telephone: '+263717761048',
      address: {
        '@type': 'PostalAddress',
        addressLocality: 'Harare',
        addressCountry: 'ZW',
      },
      sameAs: [SITE_URL],
    },
    {
      '@type': 'SoftwareApplication',
      name: '263 Smartbooks — 263 Accounts & POS Suite',
      alternateName: '263smartbooks',
      applicationCategory: 'BusinessApplication',
      operatingSystem: 'Windows, macOS, Android, iOS, Web',
      url: SITE_URL,
      image: `${SITE_URL}/og-image.png?v=4`,
      description:
        'Offline-first business accounting, 263 POS point-of-sale billing, ZIMRA VAT tax invoices, quotations, multi-currency USD & ZiG, EcoCash/InnBucks/ZIPIT payments, inventory valuation & Zimbabwe PAYE payroll.',
      offers: {
        '@type': 'AggregateOffer',
        priceCurrency: 'USD',
        lowPrice: '0',
        highPrice: '9.50',
        offerCount: '4',
      },
      publisher: {
        '@type': 'Organization',
        name: '263 Smartbooks',
      },
    },
  ],
};

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: '263 Smartbooks — 263 POS & Accounting Software Zimbabwe (USD & ZiG)',
    template: '%s | 263 Smartbooks',
  },
  applicationName: '263smartbooks',
  description:
    'Fast offline-first Point of Sale (263 POS) & complete accounting package (263 Accounts) built for Zimbabwean businesses. Manage tax invoices, quotations, USD & ZiG multi-currency, EcoCash, InnBucks, ZIPIT, inventory & ZIMRA payroll on Android, iPhone, Windows & Mac.',
  keywords: [
    '263 Smartbooks',
    '263smartbooks',
    '263 POS',
    '263 Accounts',
    'accounting software Zimbabwe',
    'POS software Zimbabwe',
    'offline POS Zimbabwe',
    'USD ZiG accounting software',
    'EcoCash POS system',
    'InnBucks ZIPIT POS',
    'ZIMRA VAT tax invoice software',
    'Zimbabwe payroll software PAYE NSSA',
    'small business bookkeeping Harare Bulawayo',
    'multi-branch inventory software Zimbabwe',
  ],
  authors: [{ name: '263 Smartbooks', url: SITE_URL }],
  creator: '263 Smartbooks',
  publisher: '263 Smartbooks',
  category: 'business',
  alternates: {
    canonical: '/',
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      'max-snippet': -1,
      'max-image-preview': 'large',
      'max-video-preview': -1,
    },
  },
  openGraph: {
    type: 'website',
    locale: 'en_ZW',
    url: SITE_URL,
    siteName: '263 Smartbooks',
    title: '263 Smartbooks — 263 POS & Accounting Software (USD & ZiG)',
    description:
      'Run 263 POS, tax invoices, quotations, EcoCash/InnBucks/ZIPIT payments, multi-branch stock & ZIMRA payroll online or offline. Start your 30-day free Premium trial.',
    images: [
      {
        url: '/og-image.png?v=4',
        width: 1200,
        height: 630,
        alt: '263 Smartbooks — 263 POS & 263 Accounts Suite',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: '263 Smartbooks — 263 POS & Accounting Software Zimbabwe',
    description:
      'Offline-first 263 POS, Tax Invoices, Quotations, USD & ZiG multi-currency, inventory & ZIMRA payroll for Android, iPhone, Windows & Mac.',
    images: ['/og-image.png?v=4'],
  },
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
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(SOFTWARE_STRUCTURED_DATA) }}
        />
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
