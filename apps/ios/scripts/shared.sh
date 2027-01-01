#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p Resources .build
cp ../../src/audience/tinyasr/assets.json Resources/
../../node_modules/.bin/esbuild scripts/safety.mjs --bundle --platform=neutral --format=iife --global-name=ASAD --target=safari18 --outfile=Resources/safety.js
cp ../../benchmarks/audience/tinyasr-inputs.json Resources/
git rev-parse HEAD >Resources/revision.txt
node --input-type=module <<'JS'
import sharp from "sharp";
import { mkdir,writeFile } from "node:fs/promises";
const assets="Resources/Assets.xcassets",folder=assets+"/AppIcon.appiconset",info={author:"xcode",version:1};
await mkdir(folder,{recursive:true});
await sharp("../../public/icons/icon-maskable-512.png").resize(1024,1024).flatten({background:"#ffffff"}).png().toFile(folder+"/Icon.png");
await writeFile(assets+"/Contents.json",JSON.stringify({info}));
await writeFile(folder+"/Contents.json",JSON.stringify({info,images:[{idiom:"universal",platform:"ios",size:"1024x1024",filename:"Icon.png"}]}));
JS
