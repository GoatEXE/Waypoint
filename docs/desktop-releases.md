# Desktop releases

The source of truth for the desktop version is the root package.json. Stable releases use a matching tag such as v0.2.0. Updating the version and pushing a release tag are explicit release actions. Routine builds and pull requests do not publish.

## Before tagging

Beta versions use a numeric suffix such as `0.2.0-beta.1` and a matching `v0.2.0-beta.1` tag. The release workflow marks the draft as a GitHub prerelease. Keep the beta manifests alongside the latest manifests. Stable builds use the plain version and a normal GitHub release. Always increase the version when replacing an installer.

Run the **check** workflow manually to build unsigned installers on Windows, macOS and Linux without creating a release. Each runner verifies the update manifest and exercises the packaged app with fresh and imported profiles. Successful runs retain installers and checksums for seven days. Pull requests run checks selected by the changed files. Pushes to main rerun the suite on Linux. Neither uploads builds.

1. Update the root version and lockfile together. Keep the service and renderer versions independent.
2. Run `npm run check`, then `npm run smoke:desktop`. The smoke test uses isolated temporary data and a local update feed with a corrupted download and a valid fixture. It never runs an installer.
3. Run `npm run dist` on Windows x64 or Linux x64. For the universal Mac package, run `npm run build` followed by `npx --no-install electron-builder --mac --universal --publish never` on a Mac.
4. Run `node scripts/verify-release.mjs v0.2.0` with the actual tag. It verifies the platform packages and updater manifest, creates the beta manifest for beta builds, then writes SHA-256 checksums under release/.
5. Confirm the installed application starts, preserves a test workspace, handles closing to the tray and exits cleanly.

## Free builds

Push the desktop work to the test/desktop-macos branch to run the Mac checks independently. GitHub builds the universal app, checks both CPU architectures and the disk image, runs the packaged app, then tests the pinned Hermes installer and gateway on the disposable runner.

Windows builds can ship without a certificate. Mac builds use a free local ad hoc signature for executable integrity. It does not establish a verified publisher or provide Apple notarization. Users may see OS warnings. Mac updates open the releases page for manual installation.

## Optional publisher signing

Configure signing material in the repository's Actions secrets. Never commit certificate files or credentials.

- Windows uses WINDOWS_CSC_LINK and WINDOWS_CSC_KEY_PASSWORD.
- macOS uses MAC_CSC_LINK and MAC_CSC_KEY_PASSWORD for Developer ID signing, plus APPLE_ID, APPLE_APP_SPECIFIC_PASSWORD and APPLE_TEAM_ID for notarization. The signed workflow marks these builds as eligible for in-app Mac updates.
- Publish checksums with every build. A checksum alone cannot establish publisher identity.

## Draft and distribution

The Desktop release workflow runs on a pushed version tag. Each native runner checks the tag, runs tests, packages its installers and verifies the release metadata. The final job waits for both the packaged desktop and live Hermes checks on Linux, Windows and macOS before verifying the assembled files and creating a GitHub draft. Drafts remain invisible to normal update checks.

Review the draft before publication. Include the Windows installer, universal Mac DMG and ZIP, Linux AppImage, deb and rpm, all generated blockmaps, platform checksum files and the latest.yml, latest-mac.yml and latest-linux.yml manifests. Keep the original artifact names. The Mac updater needs the ZIP.

Test upgrades from the preceding installed version on each OS using a disposable workspace. Confirm that Later does not interrupt work, an ordinary quit does not install, and an approved restart preserves the workspace. Verify that the service and managed gateway have stopped before the installer starts. The first public release establishes the baseline for this check.

If a release is faulty, stop distribution and issue a corrected build with a higher version. The desktop updater does not automatically downgrade.
