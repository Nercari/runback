### Fixed

- **The PTT launcher opens from the repository root.** `tools/ptt/ptt.vbs` found the `tools` folder twice instead of walking up to the repo, so the hotkey helper did not start.
- **The probe gate table reads the advanced-log report.** F03 now passes when `log-report` says advanced parameters are present.
