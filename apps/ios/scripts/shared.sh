#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p Resources .build
cp ../../src/audience/tinyasr/assets.json Resources/
../../node_modules/.bin/esbuild scripts/safety.mjs --bundle --platform=neutral --format=iife --global-name=ASAD --target=safari18 --outfile=Resources/safety.js
cp ../../benchmarks/audience/tinyasr-inputs.json Resources/
git rev-parse HEAD >Resources/revision.txt
