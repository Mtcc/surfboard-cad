# Surfboard CAD: agent ideas

This file runs the background agent for this repo.
Edit anything here, then commit and push to main. The agent reads it at the start of each run.

**How to steer it**
- Build an idea: change its status to `approved`
- Change an idea: rewrite it, then set `approved`
- Drop an idea: set `rejected`
- Add your own: copy the format and set `approved`
- Pause all building: set Mode to `paused`

The agent builds only `approved` ideas, top to bottom, one per run. It never approves its own.

Mode: active

## Direction

What the agent should focus on. Rewrite this freely.

- Make boards accurate enough to trust, from the on-screen specs to the exported files.

## Ideas

### 1. Fix the CNC export

Status: pitched

- **Why:** The file is in millimeters but its cutting speeds are in inches, so cuts run about 25x too slow. Passes are flat, with no deck curve.
- **What:** Correct the units, follow the deck shape, cut in several depth passes, and add a warning to simulate before cutting.
- **Size:** Large
- **Risk:** Needs checking in a CNC simulator before any real cut.

### 2. Add measurement and export tests

Status: pitched

- **Why:** Nothing checks that length, width, thickness and volume stay correct after a change.
- **What:** Test every board template and compare the volume shown on screen with the volume of the actual 3D shape.
- **Size:** Medium
- **Risk:** Low. May reveal that the shown volume is off.

### 3. Check and repair the AI chat connection

Status: pitched

- **Why:** The browser access header sent to the Claude API does not look like the documented one, so chat requests may be blocked.
- **What:** Confirm the header against current docs, fix it, and show clear error messages.
- **Size:** Small
- **Risk:** Low. A full test needs your own API key.


## Done

Nothing yet.
