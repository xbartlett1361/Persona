#!/bin/bash
# Owner-only, once, on a Mac signed in to iCloud: sign the prebuilt shortcut so
# anyone can add it in one tap. Writes "public/capture/Save to Persona.shortcut";
# commit and push it, and /capture's "Add to iPhone" uses it.
#   scripts/sign-shortcut.sh [https://your-persona-site]
set -euo pipefail
cd "$(dirname "$0")/.."
SITE="${1:-https://persona-demo-tau.vercel.app}"
PERSONA_SITE="$SITE" node scripts/build-shortcut.mjs
tmp="$(mktemp -d)"
cp capture/ios/save-to-persona.plist "$tmp/Save to Persona.shortcut"
plutil -convert binary1 "$tmp/Save to Persona.shortcut"
mkdir -p public/capture
shortcuts sign --mode anyone --input "$tmp/Save to Persona.shortcut" --output "public/capture/Save to Persona.shortcut"
PERSONA_SITE="$SITE" node scripts/build-shortcut.mjs
echo "Signed. Now: git add \"public/capture/Save to Persona.shortcut\" && git commit -m \"Signed shortcut\" && git push"
