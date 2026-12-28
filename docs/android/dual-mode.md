# Android builds

The phone and dual-mode TV builds share the Android backend, native player and Android application ID. Install them on separate test devices. The standalone Big Picture build still uses `index-tv.html`. Keep that entry out of the other two bundles because loading a shared lazy chunk can otherwise execute a second application entry.

Run `pnpm android:phone:build --debug` for phones or `pnpm android:tv:build --debug` for the dual-mode TV APK. Phones default to ARM64. TV builds default to ARMv7 (`armeabi-v7a`) for devices with a 32-bit Android userspace. Use `adb shell getprop ro.product.cpu.abilist` to check support on a connected device. A TV that supports only ARM64 needs `--target aarch64`. Use `--target x86_64` for an emulator. The TV default is Big Picture. Leave Big Picture from the menu to use Standard. Choose the startup preference in the Big Picture settings.

## Phone regression checks

Code Quality checks the production phone frontend on pushes to `beta-branch` and manual runs. To repeat it locally, run `pnpm run build:phone` and `python scripts/smoke-android-phone.py` with Playwright 1.65.2 and Chromium. Use `--browser` to select an installed Chrome executable. The test serves the local build offline and checks onboarding, keyboard-sized viewports, touch navigation, search, tablet rotation and device dialogs.

Before publishing an update, test both a clean install and an upgrade on Android.

- Open Harbor sign-in after language selection. Show the software keyboard, switch between fields, rotate, and use Back to dismiss the keyboard and then the dialog.
- Restore a test profile with saved progress and a linked Stremio session. Check Continue Watching, installed add-ons and API key preferences after restarting. Repeat with a tracker offline. Verify that a private profile's activity stays private.
- Open add-on details on a narrow phone. Check the actions and manifest with the keyboard open. Choose a local ebook folder, restart, and open a book.
- Start a known video, cancel while connecting, then retry. Drag the seek bar, change orientation, background the app and resume. Check the aspect ratio and subtitles. Record the device, WebView version and time for any failure. Collect only redacted diagnostics.

## Discord

Phone and TV use [discord_social_rpc](https://crates.io/crates/discord_social_rpc) with Harbor's rustls stack. No Social SDK download or client secret is required. New links request `openid sdk.social_layer_presence`, the smallest set Discord documents for presence, using the public client and PKCE. A browser must be available to handle sign-in. Register `discord-1560796168663859263:/authorize/callback`. The refresh token is encrypted with Android Keystore. Existing authorizations retain their original grants until revoked in Discord and linked again. A failed link shows the step that failed (approval, sign-in, storage or gateway; `gateway -1` means Discord rejected the token, `-2` that it could not be reached). Test linking with a live account before release.

## Controllers

gilrs has no Android backend, so on Android the page reads every controller itself through the browser's Gamepad API (`src/lib/gamepad/web-source.ts`). Once a page asks for pads, the WebView keeps their D-pad and buttons from arriving as ordinary keys, so a pad that Harbor does not read does nothing at all. A handheld with an Xbox and a Nintendo controller mode reports a different pad in each and swaps them while the app runs.

When changing controller input, check on a device or on an emulator with a pad made by `adb shell uinput`:

- Both modes of a handheld, and changing the mode while a direction is held.
- D-pad, left stick, select, back, X, Y, shoulders and Start, in Big Picture and in Standard.
- That the button marked A selects on a Nintendo pad, and that Confirm button in Settings → Controllers overrides it.

The WebView shows a pad to the page only after its first press since the app started, and that press is spent on it. On a handheld with two screens Android sends the pad to the screen in use: tap Harbor's first.

## Remote

Enable sharing on the host in Settings → Remotes. On the phone choose More → Remote and scan the phone remote QR code or paste the LAN link. This session uses the existing authenticated WebSocket protocol on port 11471. The phone keeps the target in memory until you disconnect, change profiles or close the app. Back returns to browsing. Play sends the title and episode to the paired host, which resolves its own streams. Local files and downloads stay on the phone. Test on trusted Wi-Fi. Pairing uses unencrypted WebSockets on the local network, so `scripts/android-phone-project.mjs` permits cleartext traffic in release builds too. Test pairing on a release APK, since debug builds always permit it.

## On-device media

Put Python 3, CMake and Ninja on PATH and set NDK_HOME. For ARMv7 install libclang so Whisper can generate 32-bit bindings from the Android NDK headers. Set LIBCLANG_PATH to the library directory if bindgen cannot find it. The development and build scripts stage the selected ABI of [FFmpeg and FFprobe](https://github.com/rhythmcache/ffmpeg-android/releases/tag/build-264) after checking the archive SHA-256. Keep the corresponding GPL sources and build instructions with release distributions. To stage a cached archive, use `python scripts/prepare-android-tools.py arm64-v8a <archive.zip>`. The Windows build uses a temporary Cargo path override for whisper-rs-sys 0.13.1. It corrects the host check for cross-compilation without changing the registry.

Run `python scripts/verify-apk.py <apk> --media --abi armeabi-v7a` for TV or use `--abi arm64-v8a` for phones. Run `apksigner verify --verbose <apk>` for either APK. The native tools need extraction enabled in the APK. Check that a recording can be played outside Harbor, a seek shows a new preview, and both transcription engines can download and remove a model. Check temperature and frame drops while casting with conversion enabled. Song identification samples the network stream and sends audio to the selected recognition provider on request.

Under Remotes, enable Run in the background and allow notifications. Check hosting and recording separately, then together. Stop one and verify the other continues. Disable background operation and verify the ongoing notification disappears. Sports and live TV reminders use inexact Android alarms. They are rescheduled when Harbor opens. Webhooks to external services still depend on the app being active.

## Android releases

A `v*` tag builds, signs and attaches `Harbor-1.2.3-phone-arm64.apk` and `Harbor-1.2.3-tv-armeabi-v7a.apk` to the GitHub release (`android` job in `tauri-build.yml`). Tags such as `v1.2.3` and `v1.2.3-beta` both reach installed apps. Signing uses the `ANDROID_KEYSTORE_BASE64` and `ANDROID_KEYSTORE_PASSWORD` secrets, which a maintainer creates once with `scripts/android-release-key.ps1`. Keep that key: Android refuses an update signed with another one. Use `x86_64` for emulator builds or `universal` for an APK containing all supported ABIs. The APK needs the installed signing certificate and a higher Android version code. Harbor checks the release asset SHA-256, package name, certificate and version before invoking Android’s installer. A debug install normally needs a build signed with the same debug key. Do not ship a debug APK as a release.
