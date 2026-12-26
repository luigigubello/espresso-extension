# Espresso Anti-Phishing

Open source browser extension that warns you when a login page is probably phishing.
It works on Chromium-based browsers (Chrome ≥ 116, Edge, Brave, Vivaldi, including Vivaldi on Android) and on Firefox (desktop ≥ 140, Android ≥ 142).

It is the browser counterpart of [espresso](https://github.com/luigigubello/espresso), a scanner for phishing sites created with phishing-as-a-service (PhaaS) kits. The threat model is described in [this post](https://gubello.me/blog/threat-model-phaas-platform-abuses/).

Running inside the user's browser has one big advantage over a scanner: the page is seen exactly as the victim sees it, after the Cloudflare Turnstile has been solved by a human and with a real browser that passes every anti-bot check.

## How it works

The analysis starts on every page, and again when a login form appears or moves on to the password step. But the expensive and network-bound checks only run on pages that look like a login (password field, or e-mail field plus a "Sign in / Next / Accedi" button) and are neither an official login host nor a popular domain.

On those pages the first verdict uses only what is already in the browser, so the warning never waits for the network. A second verdict follows when the lookups are done: a site that answers slowly on purpose can delay its own details, not the warning.

| Area | Signal | Where |
| --- | --- | --- |
| Domain | Registration date (RDAP via the IANA bootstrap) | `src/background/rdap.ts` |
| Domain | First certificate in CT logs (crt.sh, Cert Spotter) when RDAP has no date | `src/background/ct.ts` |
| Domain | Shared hosting platform (private section of the Public Suffix List: `pages.dev`, `github.io`, …) | `src/shared/psl.ts` |
| Domain | Popular domain (Tranco top 100k), public phishing feed | `src/background/lists.ts` |
| Domain | Bare IP, punycode | `src/shared/scoring.ts` |
| Domain | Address that imitates a protected service (`micros0ft`, `rnicrosoft`, `microsoft-login`) | `src/shared/hostname.ts` |
| Network | Redirect chain, URL shorteners, Cloudflare headers | `src/background/navigation.ts` |
| Page | Captcha (Turnstile) in front of a login form | `src/content/collect.ts` |
| Page | Brand assets (e.g. `aadcdn.msftauth.net`) and brand names on a non-brand domain | `src/shared/scoring.ts` |
| Page | Lure phrases (EN/IT), checked on the *rendered* text, so keywords split across `<span>`s or zero-width characters do not evade it | `src/shared/heuristics.ts` |
| JavaScript | Obfuscation (obfuscator.io identifiers, hex escapes, `eval`/`atob` chains, base64 blobs, anti-debugging) | `src/shared/heuristics.ts` |
| JavaScript | Anti-bot checks (`navigator.webdriver`, Selenium/PhantomJS artifacts, plugins/mimeTypes) | `src/shared/heuristics.ts` |
| JavaScript | Exfiltration to Telegram bots, Discord webhooks, form-to-mail services, IP geolocation | `src/shared/heuristics.ts` |
| Visual | Similarity of the area around the login field with known login pages | `src/shared/fingerprint.ts`, `src/background/screenshot.ts` |

Each finding adds (or removes) points; the totals for "suspicious" and "probably phishing" are configurable. The scoring is a pure function in `src/shared/scoring.ts` and is covered by tests.

### Logins inside a frame

Many logins are in an iframe. The address bar shows the page, but the password goes to the frame, so the verdict considers both (`src/shared/frames.ts`, `src/background/frames.ts`):

- text, scripts and form of the frame count as part of the page, and the visual match looks at the frame too;
- a frame of the **same site** (as Apple does) is simply part of the page;
- a frame of **another site** is reported, its domain is checked like that of the page, and the popularity of the page does not cover it: a fake login embedded in a well-known website builder is still a fake login;
- the **official login** of a protected service inside another page is fine, because the page cannot read what is typed there;
- hidden frames are ignored. A frame without an address of its own (`srcdoc`, sandboxed) belongs to the page.

### Visual references

The extension takes a screenshot, finds the login field and looks at an area of 360x420 CSS pixels around it: logo, title, field, links, button. It does not compare whole windows, because a login card looks the same around its field on a large monitor and on a phone, while everything else changes. The area becomes a coarse 36x42 grid of colour differences from the background (`src/shared/fingerprint.ts`), and the image is discarded. If the grid is close enough to a reference and the site is not one of the service's own hosts, the page is flagged.

- **Microsoft** is protected from the start, with built-in references for the desktop and phone layouts of `login.microsoftonline.com` and `login.live.com` (`data/builtin-references.json`, one fingerprint per layout).
- **Any other service** (your bank, your company): paste the addresses of the real login pages in the settings, one per line, and press **Open and learn**. Each page opens in a small window twice, as wide as a computer and as a phone, and closes by itself. You must be signed out. On Android the page opens in a tab, with the phone layout only. The popup proposes the page you are on, or saves only what is on screen.
- **Logins in two steps** (e-mail first, then password): the first page is learned as above. The password page is learned the next time you sign in, because the extension never types anything for you.
- The narrow window gives the phone layout of responsive sites. A site that looks at the browser name instead may send phones another page: import the backup on the phone (Settings, Backup) and open the login there once.
- A page that looks suspicious is not learned from a pasted address, because the address may come from a phishing message.
- When you visit a real login page that looks different from the saved ones (a new design, another language, the password step), a reference is added automatically.

### Simple and advanced view

The popup and the settings have two views, chosen with **Advanced view**. The simple one, the default, says what to do and why in plain words. The advanced one shows the score, every finding with its weight, the thresholds, the saved references and the calibration.

### Calibration

*Settings, Advanced view, Calibration* opens a list of genuine login pages in both layouts and measures them as if the extension had never seen them, even the protected ones. Whatever reaches the "suspicious" score would be a false alarm. The report (`espresso-calibration.json`) has score, findings and visual fingerprint of each page, without the parameters of the address, and stays on your computer. It says nothing about missed phishing: that needs samples.

### Warnings and false alarms

When a page is suspicious, a large banner appears at the top of the page. It lives in a closed shadow root, the styles of the page cannot hide it, and it is put back if the page removes or moves it; the toolbar badge (`!` or `?`) is a second signal that the page cannot touch.

If the page is probably phishing, Espresso also asks before you type a password, in the page or in one of its frames (`src/content/guard.ts`). **Type it anyway** is valid until you leave the page and does not mark the site as trusted. Fields that are not declared as passwords, and what a password manager fills in by itself, are not stopped.

**False alarm?** opens a confirmation page of the extension: the website cannot click it for you (clickjacking, synthetic events). Sites are trusted per full hostname, so trusting `foo.pages.dev` does not trust every site on `pages.dev`. If the login comes from another site, only that pair of page and frame is trusted.

*Sites you trust*, in the settings, lists them with the date and what Espresso had noticed. This stays in the browser (and in the backup, if you export one) and helps to calibrate the weights. You can take the trust back there or from the popup. It also ends by itself if the site gets into the phishing feed later, because it may have been hacked.

## Privacy: two modes

The user chooses the mode on the welcome page and can change it at any time from the settings (or the popup, in the advanced view). In both, page content and screenshots are analysed locally and never leave the browser.

| | Enhanced (default) | Local only |
| --- | --- | --- |
| Network requests by the extension | Yes, listed below | None |
| Visual match, address, page text, inline scripts, redirects | Yes | Yes |
| External scripts of the page | All, downloaded again | Only those on the page's own host, read back from the browser cache |
| Domain age (RDAP, Certificate Transparency) | Yes | No |
| Phishing feed, 100k popular sites | Updated daily | What was already downloaded, otherwise no feed and a short built-in list |

Requests in enhanced mode:

- For unknown login pages only, the registrable domain (and that of the frame with the login, if it is another site) is sent to the RDAP server of its TLD and, if needed, to crt.sh or Cert Spotter. Results are cached for 7 days.
- The external scripts of login pages are downloaded again from their own hosts, without cookies or referrer.
- Once a day, static lists are downloaded from this repository (`lists` branch, see below). This reveals nothing about the sites you visit.

In both modes, **Open and learn** and **Open and measure** open the addresses you pasted as ordinary pages, like typing them in the address bar.

Local only mode is enforced in one place, `src/background/net.ts`, and an end-to-end test checks that no request is attempted. It is weaker against new sites that do not imitate a saved login, and may warn a little more often on legitimate sites, because it knows fewer popular domains.

## Development

You only need Docker. `./dev` runs every task in a container and nothing is installed on your machine:

```sh
./dev check    # typecheck, unit tests, build
./dev e2e      # load the extension in headless Chromium
./dev ci       # everything, plus dist/*.zip (what GitHub Actions runs)
./dev help     # all commands
```

The first run downloads the images; the one for `e2e` includes a full Chromium. Output goes to `dist/chrome/`, `dist/firefox/` and `dist/*.zip`. `./dev clean` removes the output and the images.

Containers run as your user, without network or capabilities, and see the source read-only: they can only write `dist/`. The commands that change dependencies (`add`, `remove`, `lock`) and `icons` are the exception. Dependencies stay inside the image, so there is no `node_modules/` in the repository. If your editor needs it for autocompletion, attach it to a container.

Dependencies are for development only (esbuild, TypeScript, type definitions, playwright-core). To pin the base image, append the digest printed by `docker buildx imagetools inspect node:22-trixie-slim` to the `FROM` line of the `Dockerfile`.

`CLAUDE.md` gives context to Claude Code agents, and `.claude/settings.json` denies direct calls to npm, Node, Homebrew and pip on the host. Those rules match the command text: they prevent mistakes, they are not a sandbox.

### Load the extension

- **Chrome / Edge / Brave / Vivaldi**: `chrome://extensions` → Developer mode → *Load unpacked* → `dist/chrome`.
- **Firefox desktop**: `about:debugging#/runtime/this-firefox` → *Load Temporary Add-on* → `dist/firefox/manifest.json`. Firefox asks for the host permission on the onboarding page.
- **Firefox for Android**: a signed build from AMO, or `web-ext run -t firefox-android` over adb. The latter is the one task that needs a tool on the host, because Docker Desktop cannot reach USB devices.
- **Vivaldi for Android**: install from the Chrome Web Store once published. Not every desktop API behaves the same on mobile: test the screenshot path in particular.

### Languages

The interface is in Italian if the browser is, otherwise in English; a small switch on the welcome page and in the settings changes it. All texts are in `static/_locales/<language>/messages.json`. To add a language, copy the `en` folder, translate the messages, keep `$1`, `$2`… and add it to `LANGUAGES` in `src/shared/i18n.ts`: `./dev check` finds what is missing. The name and the description of the extension always follow the browser.

### Lists (`lists` branch)

`.github/workflows/lists.yml` runs daily and builds `psl.dat`, `tranco.txt`, `feed.txt` and `manifest.json` (with SHA-256 checksums). It force-pushes them as a single orphan commit to the `lists` branch, so the repository history does not grow.

On popular domains, where anyone can publish (`docs.google.com`), the feed lists single pages; elsewhere it lists whole hosts (`src/shared/feed.ts`).

The extension downloads them from `https://raw.githubusercontent.com/<owner>/<repo>/lists/` (`listsBaseUrl` in `src/shared/defaults.ts`, also editable in the settings).

The workflow is split in two jobs: `build` downloads the sources and runs the script with read-only permissions; `publish` has `contents: write`, checks out no code and only pushes `HEAD:refs/heads/lists`.

`GITHUB_TOKEN` cannot be restricted to a single branch, so the restriction is enforced by two repository rulesets in `.github/rulesets/`:

- `branches-except-lists.json`: on every branch except `lists`, block creation, updates, deletion and force pushes;
- `tags.json`: the same for every tag.

Repository admins are in the bypass list, so you can still push to `main`; GitHub Actions cannot. Import both files from *Settings → Rules → Rulesets → New ruleset → Import a ruleset* before enabling the workflow. If you prefer pull requests for `main`, add a `pull_request` rule to the first ruleset.

Notes:
- The phishing feed is empty until the repository variable `PHISHING_FEED_URL` points to a text file with one URL per line. The lists are public, so the terms of the feed must allow redistribution: those of [OpenPhish](https://openphish.com/terms.html) do not, unless they give written permission.
- The checksums only detect corrupted downloads. Signing the manifest (e.g. with a key embedded in the extension) would protect against a compromised workflow.

## Before publishing

- `scripts/build.mjs`: set the Firefox add-on ID (`GECKO_ID`).
- Firefox requires `data_collection_permissions` in the manifest. It is set to `none`; check whether sending domains to RDAP/CT services counts as data transmission under Mozilla's current policy.
- Calibrate the thresholds (`visualThreshold`, `suspiciousScore`, `dangerousScore`) on real samples, starting from a calibration report: the defaults are a starting point.

## Known limitations and ideas

- The visual check needs the login field on screen and a layout similar to the original. A clone with a different design is not recognised, and plain logins with the same button colour in the same place can look alike. An embedding model (e.g. MobileNet via ONNX Runtime Web, which runs in WASM) would be more robust, at the cost of a few MB.
- A login in a frame inside a frame of a third site is analysed, but not compared visually: the browser does not reveal its position.
- Text rendered as images is not read (would need OCR).
- AiTM reverse proxies serve the real Microsoft page: the visual match and the brand-assets check catch them, the content heuristics alone do not.
- No WHOIS fallback for TLDs without RDAP (port 43 is not reachable from an extension).

## License

Apache-2.0, see [LICENSE](LICENSE).
