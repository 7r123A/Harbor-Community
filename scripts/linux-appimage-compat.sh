#!/usr/bin/env bash
# Makes a built AppImage run on distributions newer than the one it was built on.
# Usage: linux-appimage-compat.sh Harbor_x.y.z_arch.AppImage (rewritten in place; needs squashfs-tools)
set -euo pipefail

image="$(readlink -f "$1")"
work="$(mktemp -d "$(dirname "$image")/compat.XXXXXX")"
trap 'rm -rf "$work"' EXIT
cd "$work"

chmod +x "$image"
offset="$("$image" --appimage-offset)"
unsquashfs -quiet -no-progress -o "$offset" -d root "$image"

# The system's Mesa needs its own libwayland-client: with an older bundled one EGL cannot start and
# the window stays black. The system's /bin/sh may likewise need a newer readline.
rm -f root/usr/lib/libwayland-client.so* root/usr/lib/libreadline.so*

# Arch's libjack is PipeWire's own and fails to load against another libpipewire, so a bundled copy of
# either stops Harbor from starting there.
bundled="$(find root \( -name 'libpipewire-0.3.so*' -o -name 'libjack.so*' \) -print)"
if [ -n "$bundled" ]; then
  echo "::error::The AppImage bundles libraries that have to come from the system:" $bundled >&2
  exit 1
fi

# Harbor needs the libraries below to start, but they only work well when they are the system's own.
# The image keeps a copy of each in a folder that is searched only on systems without that library.
hook=root/apprun-hooks/harbor-system-libraries.sh
echo 'system_libraries="$(PATH="$PATH:/usr/sbin:/sbin" ldconfig -p 2>/dev/null || true)"' > "$hook"
prefer_system() {
  local soname="$1" folder="${1%.so.*}-fallback"
  mkdir -p "root/usr/lib/$folder"
  cp -a "${@:2}" "root/usr/lib/$folder/"
  cat >> "$hook" <<HOOK
if ! grep -qE '[[:space:]]${soname//./\\.} \(libc6,(x86-64|AArch64)' <<< "\$system_libraries"; then
  export LD_LIBRARY_PATH="\$this_dir/usr/lib/$folder\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
fi
HOOK
}

# The bundled libva only looks for video drivers in the build distribution's folder and cannot open
# drivers built for a newer libva, which leaves decoding to the CPU.
if [ -e root/usr/lib/libva.so.2 ]; then
  prefer_system libva.so.2 root/usr/lib/libva.so.2*
  rm root/usr/lib/libva.so.2*
fi

# libmpv links both, and not every system has PipeWire and JACK installed.
for soname in libpipewire-0.3.so.0 libjack.so.0; do
  file="$(PATH="$PATH:/usr/sbin:/sbin" ldconfig -p | sed -nE "s/^[[:space:]]*${soname//./\\.} \(libc6,(x86-64|AArch64).*=> //p" | sort | tail -n 1)"
  if [ -z "$file" ]; then
    echo "::error::$soname is not installed here, so the AppImage would not start on systems without it." >&2
    exit 1
  fi
  prefer_system "$soname" "$file" "$(readlink -f "$file")"
  package="$(dpkg -S "$(readlink -f "$file")" | cut -d: -f1)"
  install -Dm644 "/usr/share/doc/$package/copyright" "root/usr/share/doc/$package/copyright"
done

sed -i 's|^exec "\$this_dir"/AppRun.wrapped|source "$this_dir"/apprun-hooks/"harbor-system-libraries.sh"\n&|' root/AppRun
grep -q harbor-system-libraries.sh root/AppRun

# Files staged under a strict umask would be unreadable for every user but the builder.
chmod -R a+rX,u+w root

head -c "$offset" "$image" > repacked
mksquashfs root root.squashfs -root-owned -noappend -comp zstd -Xcompression-level 19 -b 1M -quiet -no-progress
cat root.squashfs >> repacked
chmod 755 repacked
mv repacked "$image"
