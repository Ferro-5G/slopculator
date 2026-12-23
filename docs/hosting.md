# Hosting the web app

A hosted build creates a small static site: the landing page at `/`, the app at `/app` (the same single-file bundle as the release), and the privacy policy at `/privacy`. Cloudflare Pages hosts `slopculator.com`, though any static host that supports response headers and clean URLs (`/app` -> `app.html`) works.

## Building the site

Run with `SITE_URL` set to your live URL (with a trailing slash):

```sh
SITE_URL=https://your.domain/ npm run build
```

Without `SITE_URL`, `npm run build` outputs only `dist/index.html` (the standalone offline app). With `SITE_URL`, `dist/` gets:

| File | Purpose |
| --- | --- |
| `index.html` | Landing page from `site/index.html` |
| `app.html` | The app, with canonical and Open Graph tags pointing at `SITE_URL` |
| `app-desktop.webp`, `app-phone.webp` | Landing page screenshots |
| `privacy.html` | Privacy policy built from `site/privacy.html` and `src/ui/privacy.ts` |
| `_headers` | Security headers in Cloudflare's format |
| `offline-worker.js` | Service worker that caches `/app` and its install assets |
| `manifest.webmanifest`, `apple-touch-icon.png` | Home-screen installation metadata and icon |
| `preview.png`, `sitemap.xml`, `robots.txt` | Link preview image and crawler files |

Both pages inline their fonts, and the privacy page runs no script. The landing page runs one, the working example in `site/demo.js`, which the build inlines. It loads the screenshot that fits the viewport once the reader scrolls near it. The content security policies in `_headers` name scripts only by SHA-256 hash: `/` allows the example and `/app` allows `app.html`'s module script. The page is written to read the same with JavaScript off, so its markup carries the example's starting answers. `test/landing.test.ts` checks every answer the page quotes against the engine. The app's policy allows `blob:` workers because the glass renderer runs in one. Deploy the whole output directory together.

Open `/app` once on HTTPS to prepare it for offline reloads. The worker checks the network first and uses the cached app when the network fails. Sheets stay in browser storage. The landing page and privacy page require a connection.

`npm run e2e` runs `scripts/site-e2e.mjs` at the end to test the built site in Chrome under its real CSP headers. The screenshots in `site/` are Modern Dark WebPs (`1440x900` at 2x and `390x844` at 3x); retake them after major visual changes.

## Including the Redline pre-alpha

Set `REDLINE_WEB_DIR` to a built Redline web bundle containing `index.html` and `app.wasm`. The hosted build copies the entire bundle to `/app-redline/` and adds a pre-alpha link to the Redline line in the landing page's footer.

```sh
REDLINE_WEB_DIR=/path/to/dist/web SITE_URL=https://your.domain/ npx vite build --outDir dist-site
node scripts/site-e2e.mjs --no-build
```

You can also run `node scripts/sync-redline-web.mjs --from /path/to/dist/web` to stage the bundle in the ignored `redline-web/` directory. With no `--from` argument the helper uses `../slopculator-redline/dist/web`. Hosted builds use the staged bundle when `REDLINE_WEB_DIR` is unset. Without either input, the build omits Redline, and the footer links only to the page about it. Pass `--emptyOutDir` when rebuilding into a dedicated output directory outside the checkout so Vite clears old assets.

The Cloudflare Pages `release` build requires `SITE_URL` and a Redline bundle. Commit the verified bundle under `redline-web/` in the public release tree so Pages can build it. The sync script stages an ignored directory, so use `git add -f redline-web/` when preparing that public release commit.

The `/app-redline/*` rule detaches the default CSP and sets a scoped policy: same-origin scripts and styles, WASM, and inline scripts only by hash. Inline styles are blocked, so the bundle keeps its styles in files. Redline sends `X-Robots-Tag: noindex, nofollow` and a matching meta tag while staying out of `sitemap.xml` (and unblocked in `robots.txt` so crawlers can read `noindex`). The site E2E checks the two policies and reads pixels rendered by Redline's WebGL2 canvas.

## Cloudflare Pages setup

1. In Cloudflare Dashboard -> Workers & Pages, create a Pages project connected to the GitHub repo.
2. Build settings:
   - Production branch: `release`
   - Framework preset: None
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Environment variables: `SITE_URL=https://your.domain/` and `NODE_VERSION=22`
3. Attach your custom domain under Custom domains.
4. Deploy, then verify the security headers and open the app:

   ```sh
   curl -sI https://your.domain/app | grep -iE 'content-security|strict-transport|x-frame'
   ```

5. Set preview branches to None unless you want per-branch preview deploys.

Because `SITE_URL` is baked in at build time, redeploy after changing it. To deploy without Git:

```sh
SITE_URL=https://your.domain/ npm run build && npx wrangler pages deploy dist --project-name slopculator
```

### Cloudflare features to keep off

Leave these disabled so Cloudflare doesn't inject analytics or rewrite HTML (which breaks the CSP script hash):

- Web Analytics (Metrics tab)
- Zaraz
- Custom domain zone settings: Bot Fight Mode, Rocket Loader, Email Address Obfuscation, Client-side security, and HTML minification/rewriting
- Real User Measurements (RUM): Cloudflare enables this on free custom domains by default. Add the domain in Web Analytics, open Manage site, choose Disable, and save.
- Network Error Logging (zone Network settings): Pages still sends a `Nel` header on custom domains even with this off, which is why the privacy policy discloses it.

To verify no analytics script is being injected into browser responses:

```sh
curl -s -A "Mozilla/5.0 Chrome/142" -H "Accept: text/html" https://your.domain/ | grep -c cloudflareinsights
```

### Custom domain notes

Point `SITE_URL` at your custom domain and optionally add a Bulk Redirect from `*.pages.dev` to it (each origin keeps separate browser `localStorage`). Because `Strict-Transport-Security` includes subdomains, every subdomain must serve HTTPS. Give Slopculator its own domain or subdomain so other pages on the same origin can't read saved sheets.

## Updating the privacy policy

Edit `src/ui/privacy.ts`, bump `PRIVACY_UPDATED`, and regenerate `PRIVACY.md` (`test/privacy.test.ts` fails if they diverge):

```sh
node -e "import('./src/ui/privacy.ts').then(m=>require('fs').writeFileSync('PRIVACY.md', m.privacyMarkdown()))"
```
