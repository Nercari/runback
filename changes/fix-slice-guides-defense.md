### Fixed

- **Fight slices find fights after 64 KB, drop the oldest lines when capped, and keep overlapping logs in time order.** `tools/slice-fight.js` now aligns the binary search to whole timestamped lines and keeps the newest events under the 2 MB cap.
- **Guide steps carry `requires`, `exclusive`, `rep` and `profession` into the slot file.** The addon availability rules now receive the fields the bridge validates.
- **Tank defense weights keep the level base when only gear adds defense.**
