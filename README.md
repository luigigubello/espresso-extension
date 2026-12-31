# Espresso Anti-Phishing

Open source browser extension that warns you when a login page is probably phishing.
It works on Chromium-based browsers (Chrome >= 116) and on Firefox (>= 140).

It is the "browser version" of [espresso](https://github.com/luigigubello/espresso), a scanner for phishing sites, often created using phishing-as-a-service (PhaaS) kits. The threat model is described in the blog post ["Threat modeling: PhaaS, platform abuses, and content moderation"](https://gubello.me/blog/threat-model-phaas-platform-abuses/).

Running inside the user's browser has one big advantage over a scanner: the page is seen exactly as the victim sees it, after the captcha (often Cloudflare Turnstile) has been solved by a human and with a real browser that passes every anti-bot check.

Espresso already knows the logins of some popular services, and you can add your own. To share one with everybody, read [CONTRIBUTING.md](CONTRIBUTING.md#add-a-service).

## How to build

If you want to build the browser extension from the codebase:

```sh
git clone https://github.com/luigigubello/espresso-extension
cd espresso-extension
./dev package
```

The extension is in `dist/chrome` and `dist/firefox`, and as a zip file for each.

## License

Apache-2.0, see [LICENSE](LICENSE).
