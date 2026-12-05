import type { MetadataRoute } from 'next';

/**
 * Web App Manifest served dynamically by Next.js App Router at /manifest.webmanifest
 * Enables native desktop/mobile PWA installation cleanly anchored to the canonical MarrowNode origin.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'MarrowNode',
    short_name: 'MarrowNode',
    description:
      'Understand your codebase, trace how it evolved, and uncover the context behind the software you build.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0E1310',
    theme_color: '#17201B',
    categories: ['developer tools', 'productivity', 'utilities'],
    icons: [
      {
        src: '/icons/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icons/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
