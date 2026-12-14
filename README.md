# Pulse

Camera heart-rate check (rPPG) that runs entirely in the browser, in English (/) and Arabic (/ar/). Status, test results and limits: [REPORT.md](REPORT.md). Signal-processing research notes: [PHASE0_REPORT.md](PHASE0_REPORT.md).

```
npm install
npm run serve       # http://localhost:5173  (landing, /app.html, research /recorder.html)
npm test            # unit tests (DSP, face geometry, history, server security)
npm run e2e         # Playwright: Chromium desktop + mobile, WebKit; English + Arabic; synthetic-face camera; accessibility
                    # add Firefox with E2E_FIREFOX=1 (blocked from starting on some Windows machines)
npm run build       # production files in dist/ (static hosting, HTTPS required)
npm run bench       # DSP benchmark: synthetic scenarios + recorded traces in ./traces
```

Deploy `dist/` to any static HTTPS host and enable compression for `.wasm`. `dist/_headers` holds the security headers (Netlify / Cloudflare Pages format); on other hosts set the same headers from `headers.mjs`.

`traces/` holds recorded research data (health data): keep it local, never commit or deploy it.
