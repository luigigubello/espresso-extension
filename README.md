# Espresso Anti-Phishing

Open source browser extension that warns you when a login page is probably phishing.
It works on Chromium-based browsers (Chrome ≥ 116, Edge, Brave, Vivaldi, including Vivaldi on Android) and on Firefox (desktop ≥ 140, Android ≥ 142).

It is the browser counterpart of [espresso](https://github.com/luigigubello/espresso), a scanner for phishing sites created with phishing-as-a-service (PhaaS) kits. The threat model is described in [this post](https://gubello.me/blog/threat-model-phaas-platform-abuses/).

Running inside the user's browser has one big advantage over a scanner: the page is seen exactly as the victim sees it, after the Cloudflare Turnstile has been solved by a human and with a real browser that passes every anti-bot check.

## Build it yourself

You only need git and Docker:

```sh
git clone https://github.com/luigigubello/espresso-extension
cd espresso-extension
./dev package   # or ./dev ci, to run all the tests too
```

The extension is in `dist/chrome` and `dist/firefox`, and as a zip file for each.

- **Chrome, Edge, Brave, Vivaldi**: open `chrome://extensions`, turn on *Developer mode*, press *Load unpacked* and choose `dist/chrome`. Keep the folder: the browser reads the extension from there.
- **Firefox**: open `about:debugging#/runtime/this-firefox`, press *Load Temporary Add-on* and choose `dist/firefox/manifest.json`. It is removed when Firefox closes. To install it for good, Mozilla has to sign it: change `GECKO_ID` in `scripts/build.mjs` to an ID of your own first.

## License

Apache-2.0, see [LICENSE](LICENSE).
