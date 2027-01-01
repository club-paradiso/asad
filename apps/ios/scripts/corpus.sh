#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
: "${1:?Choose a private absolute directory outside the repository}"
[[ $1 == /* && $1 != "$PWD"* && ! -e "$1" ]] || exit 2
mkdir -m 700 "$1"
python3 -m venv "$1/env"
py="$1/env/bin/python"
"$py" -m pip install pyarrow
"$py" scripts/tinyasr/stage.py "$1"
"$py" scripts/tinyasr/sample.py "$1" ko extra
"$py" scripts/tinyasr/holdout.py "$1"
printf 'Copy only new-ko, new-en, new-ja, new-zh and new-vi into local Files. Google FLEURS CC BY 4.0.\n'
