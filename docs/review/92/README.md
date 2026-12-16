# A task map for Waypoint

The likely match is [rengwu/wayfinder-maps](https://github.com/rengwu/wayfinder-maps). Its [starmap design record](https://github.com/rengwu/wayfinder-maps/blob/main/docs/starmap-design.md) describes a canvas view over a dependency graph. The Claude workflow maintains an effort in Markdown tickets. Answers, exclusions and claims determine progress. The map highlights the frontier, the questions someone can tackle next. Stable initial positions, depth cues, pan and zoom help people recognize a branch after reopening it.

**Recommendation.** Trial a read-only Map alongside the project task list. Answer “What can my team start, and what does it unlock?” Selecting a star highlights its prerequisites and immediate successors. Show the task reference, owner, state and an Open task action. Keep the list available with the same filters. Use explicit labels, shapes and a direction arrow even when motion and color are unavailable.

![Proposed map with a completed brief, two available tasks, and a blocked launch](map.svg)

In this example, completing Invitations alone cannot start Launch. The support rota also feeds it. Selecting Launch should show both dependencies and let the user jump directly to either task.

## Implementation boundaries

- Use the service task IDs and directed parent → child links already exposed on BoardTaskDetail. Add a bulk, project-scoped projection of IDs, refs, titles, status, assignee and parent IDs. Fetching every detail would also load unrelated history. Include a labeled boundary node for an external prerequisite and omit private details. Never infer a dependency from message text.
- Keep Hermes authoritative for task state. Derive readiness only when the task is eligible and every prerequisite is known and complete. Treat missing parents, cycles, cancellations and archived work as explicit exceptions. A blocked seat and an unresolved dependency are different explanations.
- Start with deterministic ranks and ID tie breaks, native SVG and a keyboard-accessible list. Persist camera and selection per project. Fit on first load, retain position on updates and offer reset. Test reduced motion, 200% zoom and keyboard traversal. Benchmark 30, 300 and 1,000 nodes before choosing canvas or adding physics.
- Avoid installing a second tracker. The upstream single-session editing constraint conflicts with concurrent seats, and deriving status from Markdown would let two records disagree. A separate import adapter is only worth considering if users already maintain Wayfinder efforts.

## Trial decision

Compare time and errors finding the next actionable task and explaining a blocked task against the existing list. Include a chain, a diamond, disconnected work and an external blocker. Check that updates do not move unrelated branches. Defer decorative animation and editing until the map improves those tasks. This proposal requires no runtime or skill installation.
