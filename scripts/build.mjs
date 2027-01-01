#!/usr/bin/env node
// Builds dist/chrome and dist/firefox. Usage:
//   node scripts/build.mjs [chrome|firefox] [--watch] [--zip]

import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const args = process.argv.slice(2);
const watch = args.includes('--watch');
const zip = args.includes('--zip');
const targets = args.filter((a) => !a.startsWith('--'));
const browsers = targets.length ? targets : ['chrome', 'firefox'];

// Stable add-on ID for Firefox (required for storage and AMO). Change before publishing.
const GECKO_ID = 'espresso@gubello.me';

function manifest(browser) {
  const base = {
    manifest_version: 3,
    default_locale: 'en',
    name: '__MSG_extName__',
    short_name: 'Espresso',
    version: pkg.version,
    description: '__MSG_extDescription__',
    icons: { 16: 'icons/16.png', 32: 'icons/32.png', 48: 'icons/48.png', 128: 'icons/128.png' },
    permissions: ['storage', 'unlimitedStorage', 'alarms', 'webRequest', 'activeTab'],
    host_permissions: ['<all_urls>'],
    action: {
      default_title: 'Espresso',
      default_popup: 'ui/popup.html',
      default_icon: { 16: 'icons/16.png', 32: 'icons/32.png' },
    },
    options_ui: { page: 'ui/options.html', open_in_tab: true },
    content_scripts: [
      {
        matches: ['http://*/*', 'https://*/*'],
        js: ['content.js'],
        run_at: 'document_idle',
        // Logins are often in an iframe, also one without an address (srcdoc, blob).
        all_frames: true,
        match_origin_as_fallback: true,
      },
    ],
    // For our own pages and the background. connect-src has to stay open: scripts
    // are downloaded from the sites being analysed (see src/background/net.ts).
    content_security_policy: {
      extension_pages: [
        "default-src 'none'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self'",
        "connect-src 'self' http: https: data:",
        "object-src 'none'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'none'",
      ].join('; '),
    },
  };
  if (browser === 'chrome') {
    return { ...base, background: { service_worker: 'background.js' }, minimum_chrome_version: '116' };
  }
  return {
    ...base,
    // Firefox MV3 uses event pages ("scripts"), not service workers.
    background: { scripts: ['background.js'] },
    browser_specific_settings: {
      gecko: {
        id: GECKO_ID,
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['none'] },
      },
      gecko_android: { strict_min_version: '142.0' },
    },
  };
}

/** The files of services/ as constants: a browser cannot read folders. */
const builtinServices = {
  name: 'builtin-services',
  setup(build) {
    build.onLoad({ filter: /[\\/]builtin-services\.ts$/ }, async ({ path }) => {
      const { SERVICES, REFERENCES } = await import(`${pathToFileURL(path)}?${Date.now()}`);
      const folders = ['official', 'community'].map((group) => join(root, 'services', group));
      return {
        contents: `export const SERVICES = ${JSON.stringify(SERVICES)};\nexport const REFERENCES = ${JSON.stringify(REFERENCES)};`,
        loader: 'js',
        watchDirs: folders,
        watchFiles: folders.flatMap((folder) => readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => join(folder, f))),
      };
    });
  },
};

const entryPoints = {
  background: 'src/background/index.ts',
  content: 'src/content/index.ts',
  'ui/theme': 'src/ui/theme-first.ts',
  'ui/popup': 'src/ui/popup.ts',
  'ui/options': 'src/ui/options.ts',
  'ui/confirm': 'src/ui/confirm.ts',
  'ui/onboarding': 'src/ui/onboarding.ts',
};

async function build(browser) {
  const out = join(root, 'dist', browser);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(root, 'static'), out, { recursive: true });
  writeFileSync(join(out, 'manifest.json'), `${JSON.stringify(manifest(browser), null, 2)}\n`);

  const options = {
    absWorkingDir: root,
    entryPoints,
    outdir: out,
    bundle: true,
    // IIFE works everywhere: content scripts and Chrome classic service workers.
    format: 'iife',
    target: browser === 'chrome' ? 'chrome116' : 'firefox140',
    loader: { '.dat': 'text' },
    plugins: [builtinServices],
    // No minification: stores review the code, and it is open source anyway.
    minify: false,
    sourcemap: false,
    legalComments: 'inline',
    logLevel: 'info',
  };

  if (watch) {
    const ctx = await esbuild.context(options);
    await ctx.watch();
    return;
  }
  await esbuild.build(options);
  if (zip) {
    const file = join(root, 'dist', `espresso-${browser}-${pkg.version}.zip`);
    rmSync(file, { force: true });
    execFileSync('zip', ['-qr', '-X', file, '.'], { cwd: out });
    console.log(`Packaged ${file}`);
  }
}

for (const b of browsers) {
  if (b !== 'chrome' && b !== 'firefox') throw new Error(`Unknown target: ${b}`);
  await build(b);
}
