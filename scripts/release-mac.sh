#!/usr/bin/env bash
# Build Portside Lite for macOS (Apple silicon, the Drydock build with in-app updates) on this Mac,
# sign it with Developer ID, notarize and staple it, and publish it to Drydock as a release of the
# project "portside-lite" (https://registry.dodd.rocks/p/portside-lite). Mac builds are made here, never in CI.
#
#   scripts/release-mac.sh [version]      default: the version in src-tauri/tauri.conf.json
#   DRY_RUN=1 scripts/release-mac.sh ...  build, sign and notarize into artifacts/macos; publish nothing
#   ADHOC=1 scripts/release-mac.sh ...    ad-hoc signed test build, no Developer ID needed; never published
#
# Needs, besides ADHOC builds:
#   MAC_SIGN_IDENTITY  default "Developer ID Application: Timothy Dodd (473TMQ54K3)", in the keychain
#   NOTARY_PROFILE     notarytool keychain profile, default drydock-notary
#                      (see ~/github/drydock/scripts/mac-notarize.sh)
#   TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]  the updater key, default ~/.tauri/portside-lite.key (empty password)
#   to publish: $DRYDOCK_TOKEN, else the registry.dodd.rocks login in the macOS keychain
#
# The app is signed with the hardened runtime and a secure timestamp, notarized and stapled. The
# updater bundle (.app.tar.gz + .sig) and the dmg are then made from the stapled app, and the dmg is
# signed and notarized too. Notes: the GitHub release's body, else the annotated tag's message, else
# the commits since the previous tag.
set -euo pipefail
cd "$(dirname "$0")/.."

SLUG=portside-lite
FILE_PREFIX=PortsideLite
TARGETS=(aarch64-apple-darwin:arm64)   # rust target:Drydock arch name

conf_version() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' src-tauri/tauri.conf.json; }
VERSION=${1:-$(conf_version)}
VERSION=${VERSION#v}
TAG=v$VERSION
PRODUCT=$(python3 -c 'import json; print(json.load(open("src-tauri/tauri.conf.json"))["productName"])')
export CI=true   # no Finder windows from packaging steps

IDENTITY=${MAC_SIGN_IDENTITY:-Developer ID Application: Timothy Dodd (473TMQ54K3)}
NOTARY_PROFILE=${NOTARY_PROFILE:-drydock-notary}
NOTARIZE=$HOME/github/drydock/scripts/mac-notarize.sh
die() { echo "release-mac: $*" >&2; exit 1; }

if [ -n "${ADHOC:-}" ]; then
  IDENTITY=-
  echo "release-mac: ADHOC=1, ad-hoc signed and not notarized; this build is never published" >&2
else
  security find-identity -v -p codesigning | grep -qF "\"$IDENTITY\"" ||
    die "signing identity not in the keychain: $IDENTITY (ADHOC=1 builds without it, unpublished)"
  xcrun notarytool history --keychain-profile "$NOTARY_PROFILE" >/dev/null 2>&1 ||
    die "notarytool keychain profile '$NOTARY_PROFILE' missing or not working"
  [ -x "$NOTARIZE" ] || die "missing $NOTARIZE"
fi

if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
  [ -f "$HOME/.tauri/$SLUG.key" ] || die "no updater key: set TAURI_SIGNING_PRIVATE_KEY or create ~/.tauri/$SLUG.key"
  TAURI_SIGNING_PRIVATE_KEY=$(cat "$HOME/.tauri/$SLUG.key")
fi
export TAURI_SIGNING_PRIVATE_KEY TAURI_SIGNING_PRIVATE_KEY_PASSWORD=${TAURI_SIGNING_PRIVATE_KEY_PASSWORD:-}
if [ -f "$HOME/.tauri/$SLUG.key.pub" ]; then
  pub=$(python3 -c 'import json; print(json.load(open("src-tauri/tauri.drydock.conf.json"))["plugins"]["updater"]["pubkey"])')
  [ "$pub" = "$(tr -d '[:space:]' < "$HOME/.tauri/$SLUG.key.pub")" ] ||
    die "~/.tauri/$SLUG.key.pub doesn't match the pubkey in tauri.drydock.conf.json"
fi

OUT=artifacts/macos
rm -rf "$OUT" && mkdir -p "$OUT"
work=$(mktemp -d); notes=$(mktemp); trap 'rm -rf "$work" "$notes"' EXIT
target_dir=$(cargo metadata --format-version 1 --no-deps --manifest-path src-tauri/Cargo.toml |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')

npm ci
for t in "${TARGETS[@]}"; do
  target=${t%%:*}; arch=${t##*:}
  # The signing identity and version only for this build: tauri.conf.json keeps ad-hoc ("-") for others.
  npx tauri build --target "$target" --bundles app --features drydock-updates \
    --config src-tauri/tauri.drydock.conf.json \
    --config "{\"version\":\"$VERSION\",\"bundle\":{\"macOS\":{\"signingIdentity\":\"$IDENTITY\"}}}"
  built="$target_dir/$target/release/bundle/macos/$PRODUCT.app"
  [ -d "$built" ] || die "build produced no $built"
  app="$work/$arch/$PRODUCT.app"; mkdir -p "$work/$arch"; ditto "$built" "$app"
  codesign --verify --deep --strict "$app"
  exe="$app/Contents/MacOS/$(plutil -extract CFBundleExecutable raw "$app/Contents/Info.plist")"
  grep -qF "registry.dodd.rocks/api/v1/projects/$SLUG/tauri" "$exe" || die "updater endpoint missing from $exe"
  if [ "$IDENTITY" != - ]; then
    info=$(codesign -dv --verbose=4 "$app" 2>&1)
    grep -q '^Authority=Developer ID Application' <<<"$info" || die "$app isn't signed with Developer ID"
    grep -q 'flags=0x[0-9a-f]*([^)]*runtime' <<<"$info" || die "$app has no hardened runtime"
    grep -q '^Timestamp=' <<<"$info" || die "$app has no secure timestamp"
    "$NOTARIZE" "$app"
    xcrun stapler validate "$app"
  fi

  base="$OUT/$FILE_PREFIX-$VERSION-macos-$arch"
  # Updater bundle from the stapled app, laid out like Tauri's (the .app at the archive root).
  COPYFILE_DISABLE=1 tar --no-xattrs -czf "$base.app.tar.gz" -C "$work/$arch" "$PRODUCT.app"
  rm -f "$base.app.tar.gz.sig"
  npx tauri signer sign "$base.app.tar.gz" >/dev/null
  [ -s "$base.app.tar.gz.sig" ] || die "no updater signature for $base.app.tar.gz"

  # dmg from the stapled app, with an Applications link. hdiutil opens no Finder window.
  stage="$work/dmg-$arch"; mkdir -p "$stage"; ditto "$app" "$stage/$PRODUCT.app"; ln -s /Applications "$stage/Applications"
  hdiutil create -quiet -volname "$PRODUCT" -srcfolder "$stage" -ov -format UDZO "$base.dmg"
  if [ "$IDENTITY" != - ]; then
    codesign --force --timestamp --sign "$IDENTITY" "$base.dmg"
    "$NOTARIZE" "$base.dmg"
    xcrun stapler validate "$base.dmg"
  fi
done

gh release view "$TAG" --json body -q .body > "$notes" 2>/dev/null || true
if [ -z "$(tr -d '[:space:]' < "$notes")" ] && [ "$(git cat-file -t "$TAG" 2>/dev/null)" = tag ]; then
  git tag -l --format='%(contents)' "$TAG" > "$notes"
fi
if [ -z "$(tr -d '[:space:]' < "$notes")" ]; then
  prev=$(git describe --tags --abbrev=0 --match 'v*' "$TAG^" 2>/dev/null || true)
  git log --pretty='- %s' "${prev:+$prev..}$(git rev-parse -q --verify "$TAG" >/dev/null && echo "$TAG" || echo HEAD)" > "$notes"
fi
cp "$notes" "$OUT/notes.md"

if [ -n "${DRY_RUN:-}" ] || [ "$IDENTITY" = - ]; then
  echo "--- notes ---"; cat "$notes"; echo "--- would publish to Drydock as $VERSION ---"; ls -l "$OUT"
  exit 0
fi

export DRYDOCK_URL=${DRYDOCK_URL:-https://registry.dodd.rocks}
if [ -z "${DRYDOCK_TOKEN:-}" ]; then
  DRYDOCK_TOKEN=$(echo registry.dodd.rocks | docker-credential-osxkeychain get | python3 -c 'import json,sys; print(json.load(sys.stdin)["Secret"])')
  export DRYDOCK_TOKEN
fi
pre=()
case "$VERSION" in *-*) pre=(--prerelease) ;; esac
"$HOME/github/drydock/scripts/publish.sh" "$SLUG" "$VERSION" --notes-file "$notes" ${pre[@]+"${pre[@]}"} \
  "$OUT"/"$FILE_PREFIX-$VERSION"-macos-*
