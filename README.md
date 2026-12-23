# Waypoint

Waypoint is an early foundation for a Hermes-based delegation system. The Electron desktop app in `desktop/` runs the React interface in `app/` and the Node service in `service/`. The browser workflow is still available.

## Preview UI changes

Run `npm run preview:ui` from the repository root to open the web UI at http://127.0.0.1:5174. Vite updates the page as you edit. The dry-run workspace persists in `service/runtime/preview` and uses ports 3082 and 3083 so the desktop app can stay open. Desktop-only controls are unavailable in the browser.

Press Ctrl+C or run `npm run stop:ui` in another terminal to stop the preview. Restart it for service changes. For a production web build, run `npm run build:web`.

## Current state

- A Hermes CEO runs the organization. It runs on Hermes installed on this computer, with its own Hermes home, separate from any Hermes you use yourself. Seats are Hermes profiles in the same install; the user or the CEO hires them.
- Work is a Hermes kanban board. The gateway dispatcher starts assigned tasks on their seats. Waypoint shows the board, a GitHub-style thread per task, and an inbox of tasks waiting on you.
- Ask starts a named CEO conversation with an optional project. Onboarding starts its own conversation. Each board task also has a dedicated thread.
- Projects with local folders and optional GitHub repositories are stored by the service and reachable by the CEO through a token-protected bridge.
- Open Settings → Connectors to sign in to providers or connect GitHub. Under Seats, choose a seat and open Model or Skills to configure it.

Current limits (details in `docs/status-and-limitations.md`):

- `DRY_RUN=true` is the default; set it to `false` for live use.
- Seats share the CEO's Hermes install and credentials and run as your user account; GitHub access goes through the Waypoint GitHub App.
- Pods are boards inside the same install, not separate containers yet.
- Pods and their learning review are new.

## Desktop development

Waypoint looks for an existing Hermes executable in standard installation folders and on PATH. If Hermes is missing, choose a trusted executable during onboarding or select **Install Hermes**. After confirmation, Waypoint checks the official installer script against a pinned SHA-256 digest and runs it for Hermes 1.0.2. The installer can install dependencies and change PATH. Optional browser and computer-use tools are skipped. You can also follow the [manual installation guide](https://hermesagent.com/docs/getting-started/installation).

Use **Settings → Desktop** to change the Hermes executable, switch between dry run and live mode, manage tray behavior and notifications, or check for updates. Changing the executable or mode requires confirmation and restarts Waypoint. These choices are saved separately for fresh and imported workspaces. Launch environment overrides take priority.

To build from source, use Node 22.12 or newer. From the repository root, run the following commands.

```bash
npm ci
npm ci --prefix service
npm ci --prefix app
npm run check
npm start
```

The desktop app loads the compiled UI at `waypoint://app/`. Electron starts the service in a utility process. Requests to `/api` go through a private named pipe on Windows or a Unix socket on macOS and Linux. External links and provider sign-in open in the system browser.

Desktop state lives under Electron's Waypoint user data directory in `data/`, `hermes-home/` and `control/`. The usual locations are `%APPDATA%\Waypoint` on Windows, `~/Library/Application Support/Waypoint` on macOS and `~/.config/Waypoint` on Linux. Existing installations with a previously imported workspace continue to use `imported/data` and `imported/hermes-home`. Desktop launches ignore `service/.env`. Set environment variables before launch to override `DRY_RUN`, `HERMES_BIN`, `HERMES_PYTHON` or `HERMES_AUTO_START`. Dry run still permits gateway startup.

- `npm run build` compiles the UI and desktop shell. Run `npm run smoke:desktop` afterwards to launch a hidden window with temporary data, an unused bridge port and Hermes disabled.
- `npm run package` produces an unpacked app under `release/`. Use `npm run dist` on the target OS for Windows NSIS, macOS DMG and ZIP, or Linux AppImage, deb and rpm packaging. Local builds do not publish releases.
- Pull requests report one required `check` result. Documentation-only edits get a Git diff check. Code changes run the suite on Linux and Windows, plus a Windows desktop smoke test. Desktop and build changes also exercise the packaged app. Hermes integration changes run live checks with the desktop app’s pinned installer.
- Mac-specific files, changes near Mac platform code and Mac packaging settings add macOS verification and live tests. Use a `macos/` branch for other code changes that need Mac coverage. Run **check** manually for all three platforms and downloadable unsigned installers.

## First-run provider selection

On the Connect step, Waypoint checks for Codex and Claude Code in PATH and common desktop installation folders. The check uses executable metadata only. It does not run either CLI or read its credentials. Use **Check again** to repeat discovery and refresh the Hermes sign-in status. When authorization is required, expand **Other options** to retry or use an API key.

An authenticated provider with an existing model keeps that model. A single available subscription is preselected. When both connections are available without a configured preference, choose either one. A newly detected API key requires an explicit choice before using API billing. Waypoint reuses connections that Hermes reports as authenticated. A Codex CLI login may require separate authorization because checking status does not import that login into Hermes. If Hermes reports a detected provider as signed out, choose **Authorize Waypoint**. If the check is inconclusive, choose **Check again** or sign in manually.

## Background operation

On Windows and macOS, closing the window keeps Waypoint and its service running when the tray is available. On Linux, enable **Keep running when window closes** in the Waypoint menu if your desktop displays tray icons. The same menu lets you hide the window on minimize. Open Waypoint again from the launcher, tray or macOS Dock to restore the current window.

Use **Quit Waypoint** from the tray to stop the service and the gateway it started. Cmd+Q on macOS and Ctrl+Q on Linux also quit. Windows has no Ctrl+Q shortcut. Ctrl+1 opens Tasks, Ctrl+2 opens Inbox and Ctrl+, opens Settings. Use Cmd on macOS.

For unexpected exits, check `lifecycle.jsonl` in the desktop user data folder (`%APPDATA%\Waypoint` on Windows). It records local startup, shutdown and process failure events without message content. Waypoint keeps one previous file at 256 KiB.

On Windows, use keyboard shortcuts or the in-app sidebar for navigation. The tray shows CEO status and task and inbox counts. Under **Desktop options**, enable inbox notifications to receive counts for new blocked tasks, review requests and pod learning reviews while the window is unfocused. Existing items do not trigger startup alerts. Packaged Windows and macOS builds also offer **Open at login**. Both options are off by default on a fresh installation.

## Desktop updates

Choose **Settings → Desktop → Update channel**. Stable offers only stable releases. Beta offers both beta and stable releases. On first launch, a beta installer defaults to Beta and a stable installer defaults to Stable. Waypoint remembers the channel across restarts and upgrades. Switching back to Stable clears any beta offer and keeps your current version until a newer stable release is available.

Packaged Windows, macOS and Linux AppImage builds check GitHub releases 30 seconds after startup and every six hours while idle. Use **Check for Updates** in Desktop settings or the tray menu for a manual check. A hidden window defers the update prompt until you return.

Choose **Download** to stage an update. The app verifies the package against its release checksum. **Later** leaves the update in the menu for this session. **Restart and install** stops the service and its managed gateway before running the installer. Save work first. A normal quit does not install an update.

Unsigned macOS builds direct you to GitHub for the download. Development builds and Linux deb and rpm installations offer **View Releases**. See the [release guide](docs/desktop-releases.md) for signing, draft releases and testing.

## Browser development

Run `npm run dev:web` to start the service and Vite, sign in and open http://127.0.0.1:5173. Use `npm run dev:web -- --no-open` to skip opening the browser. To pair another browser, visit http://127.0.0.1:5173/__waypoint/pair and run `npm --prefix app run approve -- <fingerprint shown>`. The browser and desktop services both use bridge port 3080 by default. Stop one before launching the other.


The pieces still run on their own: `npm start` in `service/`, `npm run dev` in `app/`, and `npm run open` in `app/` to sign in.

## Important docs

- `docs/api.md` - service endpoints (seats, task board, CEO, projects), error shape, and the control/bridge security boundary.
- `docs/hermes-findings.md` - official Hermes documentation findings and discrepancies.
- `docs/status-and-limitations.md` - implemented status and precise limits.
