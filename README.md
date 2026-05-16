# AI Search Assistant

A Manifest V3 Chrome side panel for browser-context AI search, active-page answers, and user-directed web research.

## Commands

```sh
npm install
npm run build
npm test
```

## GitHub Pages

This repo now includes a simple static site in `docs/` plus a GitHub Actions workflow at `.github/workflows/deploy-pages.yml`.

After this folder is pushed to GitHub:

1. Create a GitHub repository for the project if you have not already.
2. Push the code to the `main` or `master` branch.
3. In GitHub, open `Settings` -> `Pages` and make sure the site is using `GitHub Actions` as the source.
4. Update the placeholder support email in `docs/index.html` and the privacy text in `docs/privacy.html`.

Your public site URL will be:

```text
https://<your-github-username>.github.io/<your-repository-name>/
```

You can use that URL as the extension homepage, support page, or privacy policy reference.
