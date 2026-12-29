#!/bin/bash
# The real screens in Chrome against a simulated phone, GitHub, keyboard and bootloader.
# AEROGU_FW=<folder with aerogu34_left.uf2, aerogu34_right.uf2, aerogu34_right_prospector.uf2, settings_reset.uf2> bash tools/e2e/run.sh
# Needs: pip install playwright, Chrome (path in CHROME), npm ci in studio/
set -e
cd "$(dirname "$0")"; mkdir -p out
(cd ../../studio && npm run build > /dev/null)
for f in kb usb; do ../../studio/node_modules/.bin/esbuild $f.ts --bundle --outfile=out/$f.js --log-level=error; done
for i in 1 2 3 4 5 6 7 8 9 10 11 12; do echo "== ui$i"; python3 ui$i.py; done
echo ALL DONE
