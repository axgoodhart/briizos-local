# Briizy routine workshop

Open `/briizy-stage.html` on the running development app. The stage opens directly
into the routine workshop. Butterfree is inspired by AudioBrowzer's
`catchembutterfree`; Oh, hello and Getting sleepy demonstrate hover and idle.
The examples start with desktop playback disabled.

Choose a routine on the left and a diamond on the timeline. Drag Briizy to set
that moment's position, or use the Moment controls for position, size, rotations,
mirroring, opacity, filters, glow, and sprite. Scrub to see transitions. Move the
playhead between diamonds and choose Add moment here to add a pose. Endpoints
stay at 0% and 100%. Sprites switch on moments; numeric CSS values interpolate.
Closely spaced moments make sudden movements. The easing on a moment controls
the transition from that moment to the next.

Play starts at the playhead. Pause holds the current position. Stop releases the
routine and restores the normal character. Space plays/pauses outside inputs;
Escape stops and leaves trigger rehearsal. Command/Ctrl Z undoes changes;
Command/Ctrl Shift Z redoes; Command/Ctrl S saves to the project.

In Trigger, choose an event, a delay, and a cooldown. Idle also has an inactivity
wait. Try trigger releases pose editing so you can hover or click Briizy.
Send a test event rehearses events such as suggestions or chat replies without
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
