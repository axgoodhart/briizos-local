# Briizy routine workshop

Open `/briizy-stage.html` on the running development app. The stage opens directly
into the routine workshop. Butterfree is inspired by AudioBrowzer's
`catchembutterfree`; Oh, hello and Getting sleepy demonstrate hover and idle.
The examples start with desktop playback disabled.

The routine's name is the big tab at the top left; click it to rename. "view all"
opens the library (new, import, export, duplicate, delete, activity log); "+" adds
a routine. The rail on the left holds Save to desktop, undo and redo at the top,
one sprite thumbnail per routine, then the property finder (magnifier, or /) and
the gear that shows or hides the controls drawer.

Diamonds on the timeline are moments; the selected one is the tall marker, and you
can drag it to change its position (the 0% and 100% endpoints stay put). Under it,
the green pill is the routine's duration (click to edit), + adds a moment at the
playhead and − removes the selected one. Drag Briizy on the canvas to set that
moment's position, or use the drawer: Move (size, a D-pad whose centre badge sets
the pixels per press, spin, tilt, turn, mirror), the filter sliders (opacity through
glow), the glow colour picker, and the sprite grid with the transition to the next
moment. Sprites switch on moments; numeric values interpolate. Closely spaced
moments make sudden movements. The drawer's Trigger and CSS tabs hold the event,
playback and export settings.

The property finder at the bottom right takes a property name: "opa" shows
opacity with its value; ↑ ↓ change it by one step (Shift for ten), "opa 45" and
Enter sets it, and a sprite name or "mirror" with Enter switches that on.

Play starts at the playhead. Pause holds the current position. The loop button
sets repetitions to 0 (forever) and back to 1. The record button rehearses the
trigger so you can hover or click Briizy. Space plays/pauses outside inputs;
Escape stops, leaves rehearsal, and closes the finder and the library. Command/Ctrl Z
undoes changes; Command/Ctrl Shift Z redoes; Command/Ctrl S saves to the project.

In the Trigger tab, choose an event, a delay, and a cooldown. Idle also has an
inactivity wait. Send a test event rehearses events such as suggestions or chat replies without
calling an AI service. Layout & diagnostics contains the previous simulation
controls and temporarily releases pose editing.

Check Enable on desktop after saving, then Save to desktop. The development save
route validates the entire library and atomically updates `src/briizy/routines.json`.
The same player runs in the stage and real overlay. Vite reloads the saved library
in development; packaged apps use the library included at build time. Restart
the desktop app once after installing the workshop changes, since the native
window sizing code has changed too.

The first eligible routine in library order wins when triggers overlap. Idle
routines stop when you interact. Loops and held poses yield to another matching
trigger; clicks and errors can interrupt a routine. Click/double-click
and right-click bindings replace the normal chat/hide gesture for that event.
Desktop automatic motion respects the operating system's reduced-motion setting;
deliberate workshop previews still play. The native window reserves transparent
space around the animation without changing the resting point. Movement beyond
the physical display naturally remains outside that display.

Drafts recover in this browser. Import merges validated JSON libraries; Export
library creates a portable copy. Deletion asks for confirmation and can be undone.
The CSS tab shows and exports the generated keyframes; JSON retains sprites and
trigger settings. Duration ranges from 0.1 to 120 seconds. Repetitions range
from 0 to 100, where 0 loops. Save, import, playback, errors, and draft changes
use the renderer logger and appear in Activity log and the app's Log Panel.

The workshop's appearance is in `src/AppCombined.css`. Its editor is
`src/briizy/stage/RoutineWorkshop.jsx`; the shared schema, player, and trigger
hook are `routineModel.js`, `routinePlayer.js`, and `useBriizyRoutines.js`.
