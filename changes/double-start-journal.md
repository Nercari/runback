### Fixed

- **A second `npm start` no longer starts a second bridge.** It prints one line with the running process id and exits 0.
- **A failed or overlapping logout journal is no longer marked done.** The journal version is recorded only after the agent returns done; the newest pending logout runs after the active one.
