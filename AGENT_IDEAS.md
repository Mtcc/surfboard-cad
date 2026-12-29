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

### 3. Check and repair the AI chat connection

Status: pitched

- **Why:** The browser access header sent to the Claude API did not match the documented one, so chat requests could be blocked.
- **Already changed (2026-12-28):** Header name corrected, greeting no longer sent as the first message, and chat edits now go through the design guardrails.
- **What is left:** Clear error messages, and a real test.
- **Size:** Small
- **Risk:** Low. A full test needs your own API key.

### 4. Give the Fish template fuller proportions

Status: pitched

- **Why:** The template lists a 13.5" nose and 14.5" tail on a 21" board. The app now draws those numbers exactly, and they make a pulled-in outline, not a classic wide fish.
- **What:** Widen the nose and tail to match published retro fish dimensions, with the source noted in the file.
- **Size:** Small
- **Risk:** Changes a template you wrote.

### 5. Show and export fin positions

Status: pitched

- **Why:** The fin setting changes nothing on the board and is missing from every export.
- **What:** Draw the fins on the bottom, add fin marks to the DXF, and warn when a swallow cut runs into them.
- **Size:** Medium
- **Risk:** Placement rules vary by shaper. Needs your preferred measurements.


## Done

### 1. Fix the CNC export (2026-12-28)

Requested directly by Matt in chat. Commit: "Make the board exact, exports usable and designs guarded".

- Separate deck and bottom programs, all in mm, following the real surface with roughing and finishing passes.
- Checked in a software foam simulation on all six templates: deepest gouge under 0.2 mm.
- Not tested on a machine. Simulate every file before cutting.

### 2. Add measurement and export tests (2026-12-28)

Requested directly by Matt in chat. Same commit. Run with `npm test`.

- Every template: length, widths, thickness, rocker and volume match the 3D shape and the STL.
- Finding: boards were drawn 1.4 to 1.9" too narrow, and the shown volume was up to 7 L above the drawn shape. Both fixed.

### Rendering accuracy and guardrails (2026-12-28)

Requested directly by Matt in chat. Same commit.

- One exact board model now feeds the 3D view, specs, volume and exports.
- Guarded sliders, design check with one-click fixes, undo and redo, and repair of bad files.
