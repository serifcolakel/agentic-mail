# Releases & Auto-Update

VeloxMail publishes signed desktop installers to GitHub Releases and updates itself from the `latest.json` manifest attached to the latest release.

## Automatic release flow (no manual tagging)

Releases are driven by the version in the repository:

1. Bump the version in these three files:
   - `package.json`
   - `src-tauri/tauri.conf.json`
   - `Cargo.toml` (`[workspace.package] version`; `src-tauri/Cargo.toml` inherits it)
2. Run `npm run version:check` locally (also enforced in CI and the release workflow).
3. Open/merge a PR into `main`.
4. On push to `main`, `.github/workflows/release.yml`:
   - computes `v<version>`;
   - skips silently if that release is already published (so normal merges without a version bump do not create releases);
   - creates a draft release for `v<version>` at the merged commit;
   - runs the full verification job (frontend lint/format/test/build + Rust fmt/clippy/test);
   - builds macOS Apple Silicon/Intel DMG, Windows NSIS installer, Linux `.deb`/`.AppImage`, `.sig` files and `latest.json`;
   - verifies `latest.json` contains all four platforms, then publishes the release.

No manual tag or publish button is needed: merging a version bump to `main` ships the release.

### Manual fallback

- Push a tag explicitly: `git tag v0.1.1 && git push origin v0.1.1` (the same workflow runs).
- Or trigger the `Release` workflow from the Actions tab / `gh workflow run release.yml --ref main`.
- Re-running a failed workflow while the release is still a draft reuses the draft and rebuilds missing assets.

## Auto-update

- Rust plugins: `tauri-plugin-updater` and `tauri-plugin-process` (registered in `src-tauri/src/lib.rs`).
- Frontend: `src/lib/updater.ts` wraps `@tauri-apps/plugin-updater` and `@tauri-apps/plugin-process`.
- Settings → Updates shows the current version, checks GitHub Releases, displays release notes and downloads/installs with progress.
- On startup (unless disabled in Settings → Updates) VeloxMail checks quietly and shows a toast when an update is available.
- Endpoint: `https://github.com/serifcolakel/agentic-mail/releases/latest/download/latest.json`.
- The updater public key lives in `src-tauri/tauri.conf.json`.
- Updating requires the release to be published (the workflow publishes automatically at the end).

## Signing keys

The signing keypair was generated locally with `tauri signer generate`:

- Private key: `~/.tauri/veloxmail-updater.key`
- Password: `~/.tauri/veloxmail-updater.password`
- Public key: `~/.tauri/veloxmail-updater.key.pub` (also embedded in `tauri.conf.json`)

GitHub repository secrets required by the release workflow:

- `TAURI_SIGNING_PRIVATE_KEY`
- `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`

Never commit the private key or its password. To rotate keys, generate a new pair, update the public key in `tauri.conf.json`, update both GitHub secrets, and publish a release signed with the new key (users on the old key must install that release manually once).

## Installer design

- macOS DMG: branded background at `src-tauri/icons/installer/dmg-background.png` (with `@2x` retina variant), window 660×420, drag VeloxMail to Applications.
- Windows NSIS: branded `headerImage` (`nsis-header.bmp`, 150×57) and `sidebarImage` (`nsis-sidebar.bmp`, 164×314), custom installer icon, English/Turkish language selector.
- Sources of the installer art live next to the generated files as SVG.

## Release checklist

- [ ] Version bumped consistently in `package.json`, `src-tauri/tauri.conf.json`, `Cargo.toml`
- [ ] `npm run version:check` passes
- [ ] All PR checks pass (frontend + Rust + secret scan)
- [ ] PR merged to `main`; Release workflow finishes with a published `v<version>` release
- [ ] If signing keys were rotated, `tauri.conf.json` pubkey and GitHub secrets are updated
