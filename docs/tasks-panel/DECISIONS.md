# Tasks panel: views and focus groups — decisions

Decided by Alex on 2026-11-19. Quotes are Alex's words. Mockups are in `mockups/` and are the spec for layout and look. The names and tasks in the mockups are placeholders.

## Views

- Three views sit under the add-task boxes and the overall progress bar: **Everything**, **Focus Groups**, **Today**.
- Everything is the full list, as before.
- Today lists tasks placed on today's calendar (earliest first), then tasks whose due date is today.
- The view you left is the view you come back to. The first time, it is Everything.

## Focus groups

- A focus group is a named, coloured group of tasks. Names and colours are yours to change.
- The starting groups are **Personal**, **Work** and **More**.
- A task is in one group at a time.
- Each group is a card with its own tasks, its own "+", and its own progress bar, worked out the same way as the overall one. Mockups: `group-card.webp`, `group-card-with-open-task.webp`, `focus-groups-view.webp`.
- On a card: "+" adds a task straight to that group; the two arrows make that group fill the view (again to put it back); X hides the group. Hiding deletes nothing.
- In a wide panel the cards sit in columns; in a narrow one they stack.

## The list under the Focus Groups tab

- One click on the tab switches to the view. A click while already there opens the list, and the rest is blurred. Mockups: `focus-groups-list.webp`, `focus-groups-list-open.webp`.
- The dot switches a group on or off in the view.
- Double-click a name to rename it. Right-click a row for colour and delete: they are shown in the empty area at the bottom of the list, and the row is outlined. The last row adds a group.
- When a group is deleted, its tasks are moved to More. More can be renamed and recoloured, but not deleted.

## How a task gets its group

- "Tasks are given a group with an ai call when they are created, with manual as fallback force. Default groups are Personal, Work, and More. if ai cant decide, fallback to More."
- New tasks are sorted by the AI model chosen for Background helpers (Settings → AI Routing), wherever the task was made.
- Until the answer arrives, the task is marked "sorting…" in every view and is listed in More. If More is switched off, the task is not shown in the Focus Groups view until it has a group.
- If the AI can't be reached or can't decide, the task is put in More and the reason is written to the Log panel.
- By hand: drag a task onto another group card, or add it with a card's "+". A task placed by hand is never moved by the AI.
- Tasks that existed before this change are sorted once, the first time the app opens afterwards.
- Putting a task in a group, by the AI or by hand, does not count as an edit of the task. Nothing that watches for task edits (automation, the calendar, the cloud copy) reacts to it.

## Look (decided 2026-11-20)

- "The borders of the category group box should follow the thematic border-radius/corner-shapes, which is also true for buttons." Done for the group cards, the buttons on them, the small add boxes and the Delete group button. The on/off dots and colour chips are left round.
- "the category menu should have 100px padding on the bottom, and that area is where the focus-groups-options menu should populate when activated."

## Not done yet

- The styling pass: gradients, glows and exact proportions from the mockups. This pass used existing theme tokens and each group's colour only.
- The four drawn icons in the open task card (gear, check, x, automate) are still drawings. They are to become SF Symbols in the styling pass.
- The Everything and Today lists carry a colour shift that the group cards do not, so a task row and its open card look different inside a group card. To be settled in the styling pass.
- Groups cannot be put in a different order by hand yet.

## For builders (skippable)

- Saved fields: table `task_focus_groups` (name, color, position, visible, is_fallback), plus `tasks.focus_group_id` and `tasks.focus_group_source` (`ai`, `manual` or `fallback`). A task with no group is waiting to be sorted. Migration: `electron/local-data/schema/019_task_focus_groups.sql`.
- Sorter: `electron/task-focus-sorter.js`, started from `electron/main.js`. One-off AI requests share `electron/background-ai.js` with Islands.
- Group placement never changes a task's `revision` or `updated_at` (`setTaskFocusGroup`, `assignTaskFocusGroups`, `archiveTaskFocusGroup`), because automation keys and optimistic saves are built on the revision. `updateTask` does not accept a group.
- View memory: the `tasks_panel_view` setting.
- Panel: `src/components/TasksPanel.jsx` with `src/components/tasks/` (TaskItem, FocusGroupsView, FocusGroupsMenu) and the hooks `useFocusGroups`, `useTasksPanelView`, `useTodayTasks`.
- Styles: the "TASKS PANEL: VIEWS + FOCUS GROUPS" block in `src/AppCombined.css`. Its tunable values are custom properties at the top of `.tasks-views` (`--tasks-*`, `--focus-*`), defaulting to existing theme tokens. The list's bottom area is `--focus-menu-options-height`. Corners come from `--ui-border-radius` and `--ui-corner-shape`.
- Browser-only preview: `src/briizify-preview-mock.js` stands in for groups and sorting.
