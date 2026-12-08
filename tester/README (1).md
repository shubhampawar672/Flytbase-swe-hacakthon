# Incident tester

Black box: drives the running product through the browser and the simulator control API.
It never reads product source or bug flags. It judges against the requirements.

## Run (in the Codespace terminal)
    cd tester
    npm install
    npx playwright install --with-deps chromium
    npm run check          # runs everything, writes report/report.md, prints HEALTHY or PROBLEMS FOUND

Run one file:  npx playwright test tests/level1.spec.ts
Debug one:     npx playwright test -g "double-click" --headed   (needs a display; otherwise use the trace)
Open a trace:  npx playwright show-trace report/artifacts/<test>/trace.zip

## Settings (env vars)
APP_URL (default http://localhost:4010), API_URL (default http://localhost:4000/api),
START_PATH (page with the start form, default /),
LEAVE_LIVE_MS, STALE_WITHIN_MS, RECOVER_MS (freshness limits, see contract.ts).

## Baseline rule
With no bug switched on the verdict must be HEALTHY. Fix every false alarm before turning a bug on.
