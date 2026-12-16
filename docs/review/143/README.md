# Routine scheduling

The control service owns the schedule. Install service dependencies with npm ci in service. No background daemon runs after Waypoint exits. Live mode checks schedules every 15 seconds. Dry run permits preview but blocks scheduling changes and execution.

Each schedule uses a numeric five-field cron expression in a named time zone. The preview and executor use the same Croner calculation. On restart or after a delay of at least a minute, the scheduler records one skip for the overdue interval and moves to the next future occurrence. It never queues catch-up work. A pending task, review or unresolved block keeps later occurrences from starting.

One serialized writer persists a unique occurrence marker and advances the schedule before task creation. An interrupted dispatch can reconnect through the marker in the task body. If no task is found within two minutes, it records a failure for review. Completed tasks, archived tasks and failed tasks map to completed, cancelled and failed runs. Task failures and removed owners appear in Inbox. Temporary runtime or owner unavailability skips the occurrence. Removing an owner or archiving a project pauses the schedule. Restore never reactivates it.

The CEO can submit a paused proposal with propose_routine. Approval, editing, pausing, resuming and deletion use the control UI. Deleted schedules keep history and linked tasks. There is no manual execution or retry.

The app images show the production web build with fixtures. The remaining images are the pre-implementation proposals. Tests use a simulated board and clock. The Windows package was checked for both scheduling dependencies and preview output.
