-- 019_task_focus_groups.sql — user-named groups in the Tasks panel.

CREATE TABLE task_focus_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  color TEXT NOT NULL, -- #rrggbb
  position INTEGER NOT NULL DEFAULT 0,
  visible INTEGER NOT NULL DEFAULT 1 CHECK (visible IN (0, 1)), -- shown in the Focus Groups view
  is_fallback INTEGER NOT NULL DEFAULT 0 CHECK (is_fallback IN (0, 1)), -- receives tasks the AI cannot place
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  deleted_at INTEGER
);
CREATE INDEX idx_task_focus_groups_position ON task_focus_groups(position, deleted_at);
CREATE UNIQUE INDEX idx_task_focus_groups_fallback ON task_focus_groups(is_fallback)
  WHERE is_fallback = 1 AND deleted_at IS NULL;

ALTER TABLE tasks ADD COLUMN focus_group_id TEXT REFERENCES task_focus_groups(id); -- NULL = waiting to be sorted
ALTER TABLE tasks ADD COLUMN focus_group_source TEXT
  CHECK (focus_group_source IS NULL OR focus_group_source IN ('ai', 'manual', 'fallback')); -- who placed it
CREATE INDEX idx_tasks_focus_group ON tasks(focus_group_id, deleted_at);
