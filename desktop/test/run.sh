#!/bin/bash
# The real app and the real aerogu-ble on Linux, against simulated devices.
# AEROGU_FW=<folder with the .uf2 of a real build> bash test/run.sh
# Needs: cargo, xvfb, dbus, libdbus-1-dev, python3 with dbus-fast. Pictures: test/out/
set -e
cd "$(dirname "$0")/.."
npm run ui > /dev/null; npm run build > /dev/null
npm run typecheck; npm test
(cd ble && cargo clippy --release -- -D warnings && cargo build --release); python3 test/ble.py
npx esbuild test/app.ts test/helper.ts --bundle --platform=node --format=esm --external:playwright-core --outdir=.test --log-level=error
xvfb-run -a dbus-run-session node .test/app.js
