import { defineConfig, type Plugin } from 'vite';

/**
 * Makes the built app openable by double-clicking dist/index.html. Browsers
 * refuse to load module scripts from file:// URLs, so the bundle is emitted as
 * a classic script and referenced as one.
 *
 * Also adds a content security policy that blocks every network connection, so
 * the browser itself enforces that the built app stays offline.
 */
function offlineBuild(): Plugin {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    'font-src data:',
    "connect-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'offline-build',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html) =>
        html
          .replace('<script type="module" crossorigin', '<script defer')
          .replace('<link rel="stylesheet" crossorigin', '<link rel="stylesheet"')
          .replace(
            '<meta charset="utf-8" />',
            `$&\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`,
          ),
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [offlineBuild()],
  // Lets the development server answer on the hosted preview address. Vite
  // refuses unknown host names by default. The built app is not affected.
  server: { allowedHosts: ['.e2b.app'] },
  build: {
    modulePreload: false,
    // Keeps styles in their own file. An IIFE build otherwise injects them from
    // script, which the policy above blocks.
    cssCodeSplit: false,
    // Inlines the font, which browsers may otherwise refuse to load from file://.
    assetsInlineLimit: 200_000,
    rolldownOptions: { output: { format: 'iife' } },
  },
});
