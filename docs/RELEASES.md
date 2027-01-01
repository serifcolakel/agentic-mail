# Releases & Auto-Update

VeloxMail publishes signed desktop installers to GitHub Releases and updates itself from the `latest.json` manifest attached to the latest release.

## Release flow

1. Bump the version in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` (workspace version).
2. Commit the bump on a feature branch / PR and merge to `main`.
3. Create and push a matching tag, e.g. `git tag v0.2.0 && git push origin v0.2.0`.
4. The `Release` workflow (`.github/workflows/release.yml`) builds and uploads:
   - macOS DMG for Apple Silicon (`aarch64-apple-darwin`) and Intel (`x86_64-apple-darwin`)
   - Windows NSIS installer (English / Turkish)
   - Linux `.deb` and `.AppImage`
   - `latest.json` updater manifest plus `.sig` signatures
5. Open the draft GitHub Release, review the assets, then publish it.

`workflow_dispatch` can also start a manual build; create the tag first if the draft release needs to match a specific version.

## Auto-update

- Rust plugins: `tauri-plugin-updater` and `tauri-plugin-process` (registered in `src-tauri/src/lib.rs`).
- Frontend: `src/lib/updater.ts` wraps `@tauri-apps/plugin-updater` and `@tauri-apps/plugin-process`.
- Settings → Updates shows the current version, checks GitHub Releases, displays release notes and downloads/installs with progress.
- On startup (unless disabled in Settings → Updates) VeloxMail checks quietly and shows a toast when an update is available.
- Endpoint: `https://github.com/serifcolakel/agentic-mail/releases/latest/download/latest.json`.
- The updater public key lives in `src-tauri/tauri.conf.json`.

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
