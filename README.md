# Surfboard CAD

Design a surfboard in the browser and export it for 3D printing, templates or CNC foam cutting.

    npm install
    npm run dev     # run the app
    npm test        # check dimensions, volume, exports and guardrails

## How it fits together

- `src/geometry/boardModel.js`: the exact shape. The view, measurements, volume and exports all read from it.
- `src/geometry/bottomContour.js`: concaves, vee and channels.
- `src/design/rules.js`: guardrails (repair, slider limits, design check).
- `src/export/`: STL (mm), DXF (inches), G-code (mm), JSON.

## How things are measured

- Nose and tail width: 12" from each end.
- Thickness: on the stringer.
- Rocker: bottom at the stringer, above the level flat spot.

## G-code

The G-code has only been checked in a software simulation, never on a machine.
Always run it in a CNC simulator, then as an air cut, before cutting foam.
