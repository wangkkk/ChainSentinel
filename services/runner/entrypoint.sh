#!/bin/sh
set -eu
mkdir -p "$HOME/.solc-select"
cp -a /opt/solc-select/. "$HOME/.solc-select/"
export PATH="$HOME/.solc-select:$PATH"
exec "$@"
