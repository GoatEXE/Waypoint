# Waypoint

Waypoint is an early foundation for a Hermes-based delegation system. The Electron desktop app in `desktop/` runs the React interface in `app/` and the Node service in `service/`. The browser workflow is still available.

## Current state

- A Hermes CEO runs the organization. It runs on Hermes installed on this computer, with its own Hermes home, separate from any Hermes you use yourself. Seats are Hermes profiles in the same install; the user or the CEO hires them.
- Work is a Hermes kanban board. The gateway dispatcher starts assigned tasks on their seats. Waypoint shows the board, a GitHub-style thread per task, and an inbox of tasks waiting on you.
- You talk to the CEO directly, in a General thread or a thread per task.
- Missions and projects (GitHub repositories) are stored by the service and reachable by the CEO through a token-protected bridge.
- Settings / Models handles CEO provider login and model; the Skills page enables or disables CEO skills.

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

Desktop state lives under Electron's Waypoint user data directory in `data/`, `hermes-home/` and `control/`. The usual locations are `%APPDATA%\Waypoint` on Windows, `~/Library/Application Support/Waypoint` on macOS and `~/.config/Waypoint` on Linux. The desktop app starts with a fresh workspace. It reads the browser workspace only when you choose to import it. Desktop launches ignore `service/.env`. Set environment variables before launch to override `DRY_RUN`, `HERMES_BIN`, `HERMES_PYTHON` or `HERMES_AUTO_START`. Dry run still permits gateway startup.

- `npm run build` compiles the UI and desktop shell. Run `npm run smoke:desktop` afterwards to launch a hidden window with temporary data, an unused bridge port and Hermes disabled.
- `npm run package` produces an unpacked app under `release/`. Use `npm run dist` on the target OS for Windows NSIS, macOS DMG and ZIP, or Linux AppImage, deb and rpm packaging. Local builds do not publish releases.
- CI builds and smoke-tests the unpacked app on each runner. Extract the matching archive before running the executable.

## First-run provider selection

On the Connect step, Waypoint checks for Codex and Claude Code in PATH and common desktop installation folders. The check uses executable metadata only. It does not run either CLI or read its credentials. **Check again** repeats discovery and asks Hermes for fresh sign-in status.

An authenticated provider with an existing model keeps that model. A single available subscription is preselected. When both connections are available without a configured preference, choose either one. A newly detected API key requires an explicit choice before using API billing. An installed CLI alone cannot authorize the CEO. If Hermes needs authorization, the existing subscription sign-in and API-key options remain available.

## Background operation

On Windows and macOS, closing the window keeps Waypoint and its service running when the tray is available. On Linux, enable **Keep running when window closes** in the Waypoint menu if your desktop displays tray icons. The same menu lets you hide the window on minimize. Open Waypoint again from the launcher, tray or macOS Dock to restore the current window.

Use **Quit Waypoint** or Ctrl+Q (Cmd+Q on macOS) to stop the service and the gateway it started. Ctrl+1 opens Tasks, Ctrl+2 opens Inbox and Ctrl+, opens Settings. Use Cmd on macOS.

The tray shows CEO status and task and inbox counts. Under **Desktop options**, enable inbox notifications to receive counts for new blocked tasks, review requests and pod learning reviews while the window is unfocused. Existing items do not trigger startup alerts. Packaged Windows and macOS builds also offer **Open at login**. Both options are off by default on a fresh installation.

## Desktop updates

Choose **Settings → Desktop → Update channel**. Stable offers only stable releases. Beta offers both beta and stable releases. On first launch, a beta installer defaults to Beta and a stable installer defaults to Stable. Waypoint remembers the channel across restarts and upgrades. Switching back to Stable clears any beta offer and keeps your current version until a newer stable release is available.

Packaged Windows, macOS and Linux AppImage builds check GitHub releases 30 seconds after startup and every six hours while idle. Use **Check for Updates** in the Waypoint or tray menu for a manual check. A hidden window defers the update prompt until you return.

Choose **Download** to stage an update. The app verifies the package against its release checksum. **Later** leaves the update in the menu for this session. **Restart and install** stops the service and its managed gateway before running the installer. Save work first. A normal quit does not install an update.

Unsigned macOS builds direct you to GitHub for the download. Development builds and Linux deb and rpm installations offer **View Releases**. See the [release guide](docs/desktop-releases.md) for signing, draft releases and testing.

## Import a browser workspace

Stop the browser service and its Hermes gateway. Start the desktop app and select **Import existing workspace** on the first onboarding screen. Choose the trusted `service/runtime/pod` directory containing `organization.json` and `hermes-home/`, then confirm the import. A separately configured external Hermes home is unsupported. Links and special files are rejected.

Allow disk space for two copies. The importer compares SHA-256 hashes of the source, backup and working copy before activating the workspace and restarting. The original folder and initial desktop data stay in place. The new workspace uses `imported/data` and `imported/hermes-home` under the desktop user data directory. The unmodified snapshot in `imported/backup` includes credentials and should be kept private. Waypoint generates a new bridge token and leaves browser sessions behind. External checkouts and absolute paths in imported records are not relocated.

To return to the initial desktop workspace, quit Waypoint completely and rename the `imported` directory to a unique unused name alongside it. Retain that folder to preserve the backup and any newer work.

## Browser development

Run `npm run dev:web` to start the service and Vite, sign in and open http://127.0.0.1:5173. Use `npm run dev:web -- --no-open` to skip opening the browser. To pair another browser, visit http://127.0.0.1:5173/__waypoint/pair and run `npm --prefix app run approve -- <fingerprint shown>`. The browser and desktop services both use bridge port 3080 by default. Stop one before launching the other.

With Developer mode on (Settings), Waypoint can update itself in place from `main` and preview a pull request from an approval on port 5174. See `docs/api.md`.

The pieces still run on their own: `npm start` in `service/`, `npm run dev` in `app/`, and `npm run open` in `app/` to sign in.

## Important docs

- `docs/api.md` - service endpoints (seats, task board, CEO, missions, projects), error shape, and the control/bridge security boundary.
- `docs/hermes-findings.md` - official Hermes documentation findings and discrepancies.
- `docs/status-and-limitations.md` - implemented status and precise limits.
