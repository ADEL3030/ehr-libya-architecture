# EHR Architecture Showcase — Live Deployment

**Live site:** https://adel3030.github.io/ehr-libya-architecture/
**Repository:** https://github.com/ADEL3030/ehr-libya-architecture (public, GitHub Pages, branch `main`, root)
**Deployed:** 31 July 2026

## What's hosted
- `/` — bilingual landing page
- `/demo/` — live React demo app (registration, Arabic fuzzy search, SOAP encounter, vitals flags, e-prescribing with allergy hard-stop, EPI card/defaulters; IndexedDB, 100% synthetic data, no backend)
- `/diagrams.html` — interactive bilingual architecture diagram pack (6 boards)
- `/blueprint.html` — full EN/AR blueprint with language toggle
- `/downloads/EHR_Libya_System_Architecture_MERN_Bilingual.docx` — the Word document
- `/src/` — demo app source (Vite + React) and blueprint markdown sources

## How to update the site
1. Edit files, rebuild demo if needed (`npm run build` in `src/demo-app` outputs to `demo/`)
2. Push to `main` with a GitHub token that has `repo` scope (Contents write) — Pages redeploys automatically in ~1–2 min
3. Note: from a Claude cloud session, repo creation and the Pages API are proxy-blocked; pushing to the existing repo works with the user's token via `git -c http.extraheader="AUTHORIZATION: basic <base64 x-access-token:TOKEN>" push`

Deployment tokens used for the initial deploy were shared in-chat and should be revoked (github.com/settings/tokens).
