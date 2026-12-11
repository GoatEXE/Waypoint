# Waypoint decisions

Status: accepted by user direction.

## Native Hermes runtime (October 2026)

- The CEO and its seats run on Hermes installed on this computer, so Waypoint works the same from `npm start` and in the planned Electron app. Docker is reserved for future pods; Waypoint no longer runs Hermes in a container.
- Waypoint always uses its own `HERMES_HOME` and never touches the user's own Hermes profiles, memory, or gateway. The Hermes program is the one on PATH (or `HERMES_BIN`); the desktop app will later be able to manage its own pinned copy instead.
- Every Hermes command and helper script goes through one host layer (`service/src/hermesHost.js`) that passes `HERMES_HOME` explicitly.
- The service owns the home's `hermes gateway run`: it starts it on service start and stops it on request.
- Seats keep a scoped GitHub boundary: the Waypoint `gh` wrapper and git credential helper issue Waypoint GitHub App tokens, inherited github.com credential helpers are reset, and git uses Waypoint's own global gitconfig.
- The move to native started from a fresh Hermes home; nothing from the earlier container was migrated.

## Organization model

- Waypoint has one Hermes CEO / chief-of-staff role that delegates, provisions, and monitors work. Seats execute it.
- Seats are Hermes profiles in the CEO's install, hired natively with `hermes profile create`. Seat definitions are jobs/personalities, not secret bundles.
- Tasks are Hermes kanban tasks. The gateway dispatcher runs them; Waypoint adds refs and a GitHub-style thread view. Comments are how the user, the CEO, and seats talk about a task.
- Pods are separate kanban boards with cloned seats that can see and message each other, created and torn down by the CEO. The CEO starts one pod per piece of work when several pieces need the same seat at once, without asking; single-seat work stays on the main board. Seats only take work that fits their role. Learning flows back to the original seats through a reviewed diff of skills and memories.
- A pod with more than one seat has a lead, one of its own seats rather than an extra agent: the seat the CEO names, or else the first one. The CEO gives the pod its work as one task for the lead, who splits it among podmates and hands in one result. The pod page shows the lead, and the user can change or clear it.
- Projects are GitHub repositories. Seats share the CEO's GitHub access.

## CEO home and bridge

- The CEO home is seeded with delegation identity only when missing, so user/learned CEO identity is not overwritten on ordinary settings or auth actions.
- The CEO receives a Waypoint bridge skill with payload schemas/examples for missions, projects, pods, and tasks.
- The bridge uses a persisted runtime bearer token under ignored `service/runtime/.../bridge-token`; a service restart must not strand the running CEO with a stale bridge token.
- Control endpoints are served only on a host-only named pipe / Unix socket; the TCP listener serves only token-authenticated `POST /bridge/tools`. The browser reaches control through the session-cookie-gated Vite `/api` proxy (cookie minted by host-only `npm run open`).

## Baselines, seats, and learning

- Pod seats are independent writable profiles cloned from the original seats.
- Review compares a pod seat's skills and memories against its baseline and promotes approved improvements to the original seat.
- Native Hermes profile clone modes copy `.env` material, so cloning must not be used to move secrets between seats deliberately; reviewed learning covers only skills and memory text.

## Secrets and provider auth

- Use native Hermes Bitwarden Secrets Manager integration for project secrets; do not implement a custom secret broker.
- Use native Hermes provider auth for account login. OpenAI Codex is exposed through native device-code OAuth. Anthropic OAuth is exposed through the native URL/code flow and requires Claude Max plus purchased extra/overage credits per Hermes docs; Claude Pro is not supported for that path.
- API-key fallback is explicit and distinct from subscription/OAuth login. Keys are stored through Hermes credential lifecycle helpers and never returned to the browser.
- Secrets, tokens, and credentials are never committed.

## Read performance

- Slow Hermes reads (tasks, seats, seat profiles, status, skills, CEO threads, usage, memory, pods) go through a service read cache. A repeat read answers from the last result and refreshes in the background. While the app is in use, a warmer refreshes recently used reads every few seconds. Any write through the service or the CEO bridge clears the cache.
- The app keeps the last response for each read in browser storage and shows it immediately on navigation or reload, then replaces it with the fresh result. Unsaved edits are never overwritten by a refresh.

## Chat attachments

- The CEO chat accepts pasted, dropped, or picked files: up to 10 per message, 10 MB each. They are saved under the CEO's Hermes home in `waypoint/attachments`, and the app shows them in the conversation.
- PNG, JPEG, GIF, and WebP images go to the model directly. `hermes chat` only takes one `--image`, so image turns run through a small launcher that adds Waypoint's images to the list Hermes already passes to the model (`_collect_query_images`). If a Hermes update renames that function, image turns fail loudly instead of silently dropping images. Turns without images run plain `hermes chat`.
- Other files are listed in the message by local path, and the CEO opens them with its file tools. They are served back to the browser only as downloads.

## Board

- The board is the organization's leadership: seats the user appoints with the Board member setting on the seat. Membership is Waypoint data (`board/members.json`), not a Hermes profile setting.
- A board meeting starts from a topic the user proposes on the Board page, or one the CEO raises with the bridge tool `convene_board`. Each member speaks in turn, then each may respond once after hearing the others or pass, and then the CEO, as chair, gives the board's answer.
- Members only discuss. The CEO's closing turn runs with the bridge skill and creates the work the meeting decided on: tasks, a project, or a mission. Every meeting and its full transcript are kept under `board/meetings`.
- One meeting runs at a time. A meeting cut short by a restart shows as interrupted and is not resumed.

## Product and UI scope

- Eventual desktop packaging target is Electron.
- Real model calls are not performed until the user completes provider login in the UI.
- Dry-run is the default; dry-run responses must never claim work was done.
