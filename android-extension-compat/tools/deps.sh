#!/bin/sh
# Fetches every jar this project needs but does not keep in version control.
#
# libs/ and tools/ hold about 100MB of third party binaries. Committing them would put a binary
# blob in every clone forever, so they are ignored and rebuilt here instead. Versions are pinned:
# a floating version would change what the compat layer compiles against without anything in the
# repository recording it. docs/THIRD-PARTY.md lists the licence of everything under libs/, which
# is the set that ships inside the installer.
#
# Run after a fresh clone, then tools/build.sh. capstan-stage also runs this
# automatically when a checkout has the layer's sources but not its jars, so a build
# runner and a fresh clone provision themselves.
set -e
R=$(cd "$(dirname "$0")/.." && pwd)
M=https://repo1.maven.org/maven2
mkdir -p "$R/libs" "$R/tools"

# Everything is downloaded and unpacked in here first and moved into place once it is complete, so
# an interrupted run leaves nothing behind that the next one would take for a finished file.
NEW="$R/tools/dex-tools/.new"
rm -rf "$NEW"
trap 'rm -rf "$NEW"' EXIT
mkdir -p "$NEW/zip" "$NEW/lib"

if command -v sha256sum >/dev/null 2>&1; then
  SHA=sha256sum
elif command -v shasum >/dev/null 2>&1; then
  SHA="shasum -a 256"
else
  echo "FAILED no sha256sum or shasum to verify the jars with" >&2
  exit 1
fi

# Every jar this script leaves behind, with its checksum. capstan-stage reads the same list to tell
# whether the script has to run. After a version changes, record its new jar in there.
LIST="$R/tools/deps.sha256"

# listed <path under $R>: the checksum recorded for a file, or nothing.
listed() {
  while read -r sum path; do
    if [ "$path" = "$1" ]; then echo "$sum"; fi
  done < "$LIST"
}

# intact <sha256> <file>
intact() {
  [ -s "$2" ] || return 1
  case "$($SHA "$2")" in "$1 "*) ;; *) return 1 ;; esac
}

# get <folder> <url> [sha256]
# Without a checksum given here the file has to be in the list, so a moved or re-uploaded file
# stops the build instead of reaching an installer, and a damaged one is downloaded again.
get() {
  name=${2##*/}
  out="$1/$name"
  want=${3:-$(listed "${out#"$R/"}")}
  if [ -z "$want" ]; then echo "FAILED $name has no checksum in tools/deps.sha256"; exit 1; fi
  if intact "$want" "$out"; then echo "  have $name"; return; fi
  if [ -e "$out" ]; then echo "  bad  $name, downloading it again"; else echo "  get  $name"; fi
  # Limits a stall and not the whole download: the compiler alone is 57MB.
  curl -sSL --fail --retry 3 --retry-all-errors --connect-timeout 30 --speed-limit 10000 --speed-time 60 \
    -o "$NEW/$name" "$2" || { echo "FAILED $2"; exit 1; }
  if ! intact "$want" "$NEW/$name"; then
    echo "FAILED $name does not match its pinned checksum"
    echo "  want $want"
    echo "  have $($SHA "$NEW/$name" | cut -d' ' -f1)"
    exit 1
  fi
  mv "$NEW/$name" "$out"
}

maven() { get "$2" "$M/$1"; }

echo "libs/ (compiled against, and shipped inside the installer)"
maven com/google/code/gson/gson/2.11.0/gson-2.11.0.jar "$R/libs"
maven com/fasterxml/jackson/core/jackson-annotations/2.17.2/jackson-annotations-2.17.2.jar "$R/libs"
maven com/fasterxml/jackson/core/jackson-core/2.17.2/jackson-core-2.17.2.jar "$R/libs"
maven com/fasterxml/jackson/core/jackson-databind/2.17.2/jackson-databind-2.17.2.jar "$R/libs"
maven com/fasterxml/jackson/module/jackson-module-kotlin/2.17.2/jackson-module-kotlin-2.17.2.jar "$R/libs"
maven org/jsoup/jsoup/1.18.1/jsoup-1.18.1.jar "$R/libs"
maven org/jetbrains/kotlin/kotlin-reflect/2.2.20/kotlin-reflect-2.2.20.jar "$R/libs"
maven org/jetbrains/kotlin/kotlin-stdlib/2.2.20/kotlin-stdlib-2.2.20.jar "$R/libs"
# Extensions are built against CloudStream, which builds against current kotlinx-coroutines. A layer
# that ships an older one loads them until the first coroutine call and then dies with
# NoSuchMethodError: BuildersKt.runBlockingK, which only exists from 1.11.0. The version tracks what
# the extensions are compiled against, not what is newest.
maven org/jetbrains/kotlinx/kotlinx-coroutines-core-jvm/1.11.0/kotlinx-coroutines-core-jvm-1.11.0.jar "$R/libs"
maven org/jetbrains/kotlinx/kotlinx-serialization-core-jvm/1.7.3/kotlinx-serialization-core-jvm-1.7.3.jar "$R/libs"
maven org/jetbrains/kotlinx/kotlinx-serialization-json-jvm/1.7.3/kotlinx-serialization-json-jvm-1.7.3.jar "$R/libs"
maven com/squareup/okhttp3/okhttp/4.12.0/okhttp-4.12.0.jar "$R/libs"
maven com/squareup/okio/okio-jvm/3.9.0/okio-jvm-3.9.0.jar "$R/libs"
maven org/mozilla/rhino/1.8.1/rhino-1.8.1.jar "$R/libs"
maven com/google/protobuf/protobuf-javalite/4.35.1/protobuf-javalite-4.35.1.jar "$R/libs"

echo "libs/ from outside Maven Central"
get "$R/libs" "https://jitpack.io/com/github/TeamNewPipe/NewPipeExtractor/v0.26.5/NewPipeExtractor-v0.26.5.jar"
get "$R/libs" "https://github.com/HarborCommunity/Harbor/releases/download/nanojson-e9d656d/nanojson-e9d656d.jar"

echo "tools/ (the compiler, used to build, never shipped)"
maven org/jetbrains/kotlin/kotlin-compiler-embeddable/2.2.20/kotlin-compiler-embeddable-2.2.20.jar "$R/tools"
maven org/jetbrains/kotlin/kotlin-daemon-embeddable/2.2.20/kotlin-daemon-embeddable-2.2.20.jar "$R/tools"
maven org/jetbrains/kotlin/kotlin-script-runtime/2.2.20/kotlin-script-runtime-2.2.20.jar "$R/tools"
maven org/jetbrains/intellij/deps/trove4j/1.0.20200330/trove4j-1.0.20200330.jar "$R/tools"
maven org/jetbrains/annotations/24.1.0/annotations-24.1.0.jar "$R/tools"
for name in kotlin-stdlib-2.2.20.jar kotlin-reflect-2.2.20.jar kotlinx-coroutines-core-jvm-1.11.0.jar; do
  if ! intact "$(listed "tools/$name")" "$R/tools/$name"; then
    cp "$R/libs/$name" "$NEW/$name"
    mv "$NEW/$name" "$R/tools/$name"
  fi
done

echo "dex-tools/ (Dalvik to JVM conversion, shipped inside the installer)"
DEXLIB="$R/tools/dex-tools/lib"
# dex_tools_in <folder>: whether it holds every listed jar of the archive.
dex_tools_in() {
  while read -r sum path; do
    case "$path" in
      tools/dex-tools/lib/*) intact "$sum" "$1/${path##*/}" || return 1 ;;
    esac
  done < "$LIST"
}
if dex_tools_in "$DEXLIB"; then
  echo "  have dex-tools"
else
  get "$NEW/zip" "https://github.com/pxb1988/dex2jar/releases/download/v2.4/dex-tools-v2.4.zip" \
    ee7c45eb3c1d2474a6145d8d447e651a736a22d9664b6d3d3be5a5a817dda23a
  # libarchive's bsdtar reads zip files and is present where unzip is not (Arch builds, for one).
  BSDTAR=$(command -v bsdtar || true)
  # Windows ships it as tar.exe; the tar in Git Bash is GNU tar, which can't read zips.
  if [ -z "$BSDTAR" ] && [ -x "$SYSTEMROOT/System32/tar.exe" ]; then BSDTAR="$SYSTEMROOT/System32/tar.exe"; fi
  if command -v unzip >/dev/null 2>&1 &&
    unzip -j -o "$NEW/zip/dex-tools-v2.4.zip" 'dex-tools-v2.4/lib/*.jar' -d "$NEW/lib" >/dev/null; then
    :
  elif [ -n "$BSDTAR" ]; then
    # Relative names, since Git Bash can't always translate its own paths for a Windows program.
    (cd "$NEW/zip" && "$BSDTAR" -xf dex-tools-v2.4.zip)
    cp "$NEW/zip"/dex-tools-v2.4/lib/*.jar "$NEW/lib"/
  else
    echo "FAILED no working unzip or bsdtar to extract dex-tools with"
    exit 1
  fi
  if ! dex_tools_in "$NEW/lib"; then
    echo "FAILED the unpacked dex-tools do not match tools/deps.sha256"
    exit 1
  fi
  rm -rf "$DEXLIB"
  mv "$NEW/lib" "$DEXLIB"
fi

# All of these folders end up on a class path as a whole, so the old version of a jar that moved on
# would come along, and first: the class path is in alphabetical order.
for jar in "$R/libs"/*.jar "$R/tools"/*.jar "$DEXLIB"/*.jar; do
  if [ -z "$(listed "${jar#"$R/"}")" ]; then
    echo "  drop ${jar##*/}, which is not listed"
    rm -f "$jar"
  fi
done

echo
echo "Test fixtures are not fetched:"
echo "  samples/*.cs3 (13 fixtures, only needed by the live tests)"
echo
echo "deps ok"
