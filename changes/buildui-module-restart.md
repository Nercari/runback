### Fixed

- **An update that adds an addon file now asks for a game restart.** Runback's chat window code moved into a new file, `Forever_UI.lua`. The game finds a new addon file only when it starts, so `/reload` after the update left the window out. Setup now reports new addon files, and the launcher asks you to restart the game when there are any.
