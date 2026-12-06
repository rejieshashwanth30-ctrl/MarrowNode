import type { Metadata, Viewport } from 'next';
import { Inter, IBM_Plex_Mono } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/components/ThemeProvider';
import { PwaProvider } from '@/components/PwaProvider';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const ibmPlexMono = IBM_Plex_Mono({
  weight: ['400', '500', '600'],
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  metadataBase: new URL('https://www.marrownode.online'),
  applicationName: 'MarrowNode',
  title: {
    default: 'MarrowNode — The Memory Layer for Software',
    template: '%s | MarrowNode',
  },
  description: 'Understand your codebase, trace how it evolved, and uncover the context behind the software you build.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { url: '/favicon.png', type: 'image/png' },
    ],
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'MarrowNode',
  },
  alternates: {
    canonical: 'https://www.marrownode.online',
  },
  openGraph: {
    title: 'MarrowNode — The Memory Layer for Software',
    description: 'Understand your codebase, trace how it evolved, and uncover the context behind the software you build.',
    url: 'https://www.marrownode.online',
    siteName: 'MarrowNode',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'MarrowNode — The Memory Layer for Software',
    description: 'Understand your codebase, trace how it evolved, and uncover the context behind the software you build.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F6F6F2' },
    { media: '(prefers-color-scheme: dark)', color: '#131815' },
  ],
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${ibmPlexMono.variable}`}>
      <body className="min-h-screen bg-ivory text-text-primary antialiased font-sans selection:bg-forest selection:text-white dark:bg-[#0E1310] dark:text-[#F2F3EE]">
        <ThemeProvider>
          <PwaProvider>
            {children}
          </PwaProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
