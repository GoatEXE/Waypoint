# Independent CEO conversations

In the CEO panel, choose **Threads → New conversation**. Give the discussion a title and optionally choose a project. General means unassigned. The original General and task chats keep their existing IDs, files and sessions.

[Conversation list](app-threads.png) · [Linked tasks](app-tasks.png) · [Original list proposal](threads-460.png) · [Original detail proposal](detail-460.png)

## What survives a switch or restart

- Named conversations store their title, optional project ID, task IDs, settled state, transcript and latest session ID together under `ceo-threads`. Waypoint replaces the file atomically after each change. The list uses the latest message time, falling back to creation time for an empty conversation.
- Each conversation can run one reply. Switching leaves that process running. The panel keeps unsent text and uploads in memory per conversation until the app reloads. Read markers live in this browser profile. Tool events come from each process. Shared bridge events lack a conversation ID, so Waypoint omits them while several replies run.
- A pending user message is saved before Hermes starts. Stop requests termination of that chat process. A crash can leave a pending message without a live process. Waypoint flags uncertain outcomes and never replays them automatically. Check the board before retrying because delegated work may have started.
- Settling waits for a reply to finish or stop. Reopening reuses the saved session. Linking or unlinking tasks leaves their comments and execution alone. Deletion removes the Waypoint transcript and links after confirmation and attempts to archive the Hermes session. Shared uploads and durable CEO memory can remain.

## Transcript and model context

Named chats retain the full local transcript and initially render the latest 100 entries. Legacy General and task files still use `HERMES_CEO_MAX_MESSAGES` (default 100, including activity). Previously trimmed entries cannot be restored from those files.

Each new conversation starts with a unique Hermes name. Later turns use the stored session ID. The final result ID takes precedence over the initial ID after rollover. Separate chats share the CEO profile and durable memory. Hermes may compress older messages, so visible text can outlive exact model recall. Longer context can increase input cost and latency.

Verified against the installer pin in desktop/src/hermesSetup.ts, Hermes 1.0.2, by inspecting the pinned [compression policy](https://github.com/NousResearch/hermes-agent/blob/750c82d8c6ea29fe0d431cd71d4baef86692eb64/agent/context_compressor.py#L2879) and [handoff](https://github.com/NousResearch/hermes-agent/blob/750c82d8c6ea29fe0d431cd71d4baef86692eb64/agent/conversation_compression.py#L3180). Compression uses token pressure and guards against repeated attempts. The constructor defaults to 50%, subject to configuration and context sizing. A persisted handoff can mint a child session and publish compressed messages with a parent link. The runtime also has recovery for a rotated session.

## Further verification

The automated test simulates concurrent Hermes processes and a parent-to-child session change. Verify provider-specific rollover against a live model by forcing compression, restarting Waypoint and checking the next turn against the returned child ID. For unusually large histories, measure file rewrite cost and consider paged storage. Recovery of a missing Hermes session and cleanup of unreferenced uploads remain separate work.
