# Contributing

Issues and pull requests are welcome. Run `./dev ci` before opening a pull request: it only needs Docker.

## Add a service

New services go in [services/community/](services/README.md): they ship with the extension, and each user can search them and turn them on. You can propose any service, small ones too, but popular ones are reviewed first. The maintainers may later move one to `services/official/`, which is on for everybody.

1. In the settings of Espresso, choose **Add new login** and add the genuine login page. Start from an address that you know, never from a link in a message.
2. Look for false alarms, above all if the name is a common word or its logo is on the login buttons of other sites. In the advanced view, use **Calibration** on some genuine logins of other sites: none must look like the new service.
3. Open the service in the list and press **Export**. To correct a built-in service, use **Export** in the advanced view.
4. Put the file in `services/community/`, named after the service: `tea-bank.json`. Read it: there must be no address that is private or only yours.
5. Run `./dev services`. If you like, `./dev model-check services/community/tea-bank.json` too: it tells whether the neural network recognises the logo. GitHub runs both on the pull request. You never need to train the network.
6. Open a pull request with one service. In its description write where the official address can be verified, and add **a screenshot of the login page**, on a computer and on a phone, for comparison. Screenshots go only in the pull request, never in the repository, and must not show personal data.

The file must have:

- **Only hosts where the password is really typed.** Never a domain where users can publish content (`login.live.com` is good, `live.com` is not) or a shared platform (`example.pages.dev`).
- **Both layouts**, computer and phone, and the logo. The extension takes them at the right size by itself.
- **A name that is not taken.** If two services really have the same name, add what tells them apart, such as the country: `Tea Bank (Italy)`.

The [JSON Schema](services/schema/v1.json) describes every field.

For a login that only your company uses, share the exported file with your colleagues: they can add it with **Import from a file**.

## Use of AI

- **Allowed**: using AI to debug or to write code. You are responsible for what you submit: read it, understand it, and test it.
- **Not allowed**: using AI to communicate with other humans.
- **Not allowed**: creating issues or pull requests in bulk or in a fully automated way that floods the project.

Contributions that do not follow these rules may be closed without an answer.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md), not in public issues.
