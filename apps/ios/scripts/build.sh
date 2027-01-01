#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/shared.sh
rev=$(node -p 'require("./Resources/assets.json").code')
dir="$PWD/.build/$rev"
if [[ ! -d "$dir/.git" ]]; then
  git init -q "$dir"
  git -C "$dir" remote add origin https://github.com/dkaraush/tinyasr.git
  git -C "$dir" config remote.origin.promisor true
  git -C "$dir" config remote.origin.partialclonefilter blob:none
fi
if ! git -C "$dir" cat-file -e "$rev^{commit}" 2>/dev/null; then
  git -C "$dir" fetch --depth=1 --filter=blob:none origin "$rev"
fi
git -C "$dir" sparse-checkout set src include
git -C "$dir" checkout -q --detach "$rev"
test "$(git -C "$dir" rev-parse HEAD)" = "$rev"
git -C "$dir" diff --exit-code HEAD
cp "$dir/LICENSE" Resources/TinyASR-LICENSE.txt
sim=aarch64-apple-ios-sim
if [[ $(uname -m) == x86_64 ]]; then sim=x86_64-apple-ios; fi
args=()
for target in aarch64-apple-ios "$sim"; do
  rustup target add "$target"
  (cd "$dir"; cargo build --offline --release --features c-api --target "$target")
  args+=(-library "$dir/target/$target/release/libtinyasr.a" -headers "$dir/include")
done
rm -rf .build/TinyASR.xcframework
xcodebuild -create-xcframework "${args[@]}" -output "$PWD/.build/TinyASR.xcframework"
cp "$dir/include/tinyasr.h" .build/
xcodegen generate
