#!/bin/sh
# Strict tsc against the installed pi package: node --test strips types without checking them.
set -eu
cd "$(dirname "$0")/.."
ROOT="$(pwd -P)"
P="${PI_PACKAGE_DIR:-$(npm root -g 2>/dev/null)/@earendil-works/pi-coding-agent}"
if [ ! -d "$P" ]; then
	echo "typecheck: @earendil-works/pi-coding-agent not found; set PI_PACKAGE_DIR" >&2
	exit 2
fi
TSC="${TSC:-tsc}"
if ! command -v "$TSC" >/dev/null 2>&1; then
	echo "typecheck: tsc not found; install typescript" >&2
	exit 2
fi
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
cat > "$WORK/tsconfig.json" <<EOF
{"compilerOptions":{"strict":true,"noEmit":true,"target":"es2024","module":"nodenext","moduleResolution":"nodenext","allowImportingTsExtensions":true,"skipLibCheck":true,"verbatimModuleSyntax":true,
"typeRoots":["$P/node_modules/@types"],"types":["node"],"baseUrl":"/",
"paths":{"@earendil-works/pi-coding-agent":["$P/dist/index.d.ts"],"@earendil-works/pi-tui":["$P/node_modules/@earendil-works/pi-tui/dist/index.d.ts"]}},
"include":["$ROOT/**/*.ts"]}
EOF
"$TSC" -p "$WORK/tsconfig.json"
