### Fixed

- **Chat names with accented letters (á, ç, ã) no longer show a broken glyph.** Titles, renames and the short game-chat echo are cut on whole letters, and a title starting with an accented letter keeps it (ported from upstream 171c8f2). `tests/addon_test.js` covers it.
