#!/bin/sh
set -eu

# solc-select resolves its state directory from HOME and gives SOLC_VERSION
# precedence over the global-version file. This runner switches the global
# version per request, so an inherited override must not shadow that choice.
: "${HOME:=/home/runner}"
export HOME
unset SOLC_VERSION

mkdir -p "$HOME/.solc-select"
cp -a /opt/solc-select/. "$HOME/.solc-select/"
export PATH="$HOME/.solc-select:$PATH"

selected_version="$(cat "$HOME/.solc-select/global-version")"
selected_binary="$HOME/.solc-select/artifacts/solc-$selected_version"
if [ ! -x "$selected_binary" ]; then
    echo "Configured Solidity compiler is missing or not executable: $selected_binary" >&2
    exit 1
fi

exec "$@"
