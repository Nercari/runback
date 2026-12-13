### Fixed

- **A Claude chat now sees the character as it is now, not as it was when the chat began.** Claude Code ignores a new system prompt on a resumed session, so each later message now carries the current game context alone (ported from upstream eec91ba). `tests/agents_test.js` covers it.
