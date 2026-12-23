import { useLayoutEffect, useRef, useState } from 'react';
import { computeTaskStats } from '../../hooks/useTasks';
import { GLYPH } from '../islands/catalog';
import { TASK_DRAG_TYPE } from './TaskItem';

// ==== FOCUS GROUPS LAYOUT ====
const COLUMN_MIN_WIDTH = 290; // px a group card needs before another column opens

function useColumnCount(ref, wanted) {
  const [fits, setFits] = useState(1);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const measure = () => {
      if (node.clientWidth === 0) return; // hidden, e.g. while briizify has focus: keep the last layout
      setFits(Math.max(1, Math.floor(node.clientWidth / COLUMN_MIN_WIDTH)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return Math.max(1, Math.min(fits, wanted));
}

function FocusGroupCard({ group, tasks, enlarged, renderTask, onAddTask, onToggleEnlarged, onHide, onDropTask }) {
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [dropTarget, setDropTarget] = useState(false);
  const stats = computeTaskStats(tasks);
  const acceptsDrag = (e) => e.dataTransfer.types.includes(TASK_DRAG_TYPE);

  const submit = async (e) => {
    e.preventDefault();
    const clean = title.trim();
    if (!clean) return;
    if (await onAddTask(clean, group)) setTitle(''); // stays open for the next task
  };

  return (
    <section
      className={`focus-group${enlarged ? ' is-enlarged' : ''}${dropTarget ? ' is-drop-target' : ''}`}
      style={{ '--focus-group-color': group.color }}
      // Task drags stop here: react-dnd on window would otherwise refuse the drop
      onDragOver={(e) => {
        if (!acceptsDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setDropTarget(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setDropTarget(false);
      }}
      onDrop={(e) => {
        if (!acceptsDrag(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(false);
        onDropTask(e.dataTransfer.getData(TASK_DRAG_TYPE), group);
      }}
    >
      <header className="focus-group-header">
        <span className="focus-group-name">{group.name}</span>
        <button
          type="button"
          className="focus-group-btn focus-group-btn--add"
          title={`Add a task to ${group.name}`}
          aria-expanded={adding}
          onClick={() => setAdding((open) => !open)}
        >{GLYPH.plus}</button>
        <button
          type="button"
          className="focus-group-btn"
          title={enlarged ? 'Show the other groups again' : `Show only ${group.name}`}
          aria-pressed={enlarged}
          onClick={() => onToggleEnlarged(group)}
        >{enlarged ? GLYPH.collapse : GLYPH.expand}</button>
        <button
          type="button"
          className="focus-group-btn"
          title={`Hide ${group.name}`}
          onClick={() => onHide(group)}
        >{GLYPH.close}</button>
      </header>

      {adding && (
        <form className="focus-group-add-form" onSubmit={submit}>
          <input
            type="text"
            className="focus-group-add-input"
            value={title}
            autoFocus
            aria-label={`New task in ${group.name}`}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Escape') return;
              e.stopPropagation();
              setAdding(false);
              setTitle('');
            }}
          />
          <button type="submit" className="focus-group-btn" disabled={!title.trim()} title="Add">{GLYPH.plus}</button>
        </form>
      )}

      <div className="focus-group-tasks">
        {tasks.length === 0
          ? <div className="task-item empty">No tasks yet</div>
          : tasks.map((task) => renderTask(task, { draggable: true }))}
      </div>

      {stats.total > 0 && (
        <div className="overall-progress focus-group-progress">
          <div className="progress-bar-container">
            <div className="progress-bar-fill" style={{ width: `${stats.progressPercent}%` }} />
          </div>
          <span className="progress-percent">{stats.progressPercent}%</span>
        </div>
      )}
    </section>
  );
}

/** Switched-on focus groups as cards, dealt across as many columns as the panel fits. */
function FocusGroupsView({ groups, tasksByGroup, enlargedGroupId, renderTask, onAddTask, onToggleEnlarged, onHide, onDropTask }) {
  const ref = useRef(null);
  const shown = groups.filter((group) => group.visible);
  const enlarged = shown.find((group) => group.id === enlargedGroupId) || null;
  const cards = enlarged ? [enlarged] : shown;
  const columnCount = useColumnCount(ref, cards.length);
  const columns = Array.from({ length: columnCount }, (_, column) => (
    cards.filter((_group, index) => index % columnCount === column) // fixed deal, so cards never jump columns as they grow
  ));

  return (
    <div className="focus-groups" ref={ref}>
      {cards.length === 0 && <div className="task-item empty">No focus groups are switched on</div>}
      {cards.length > 0 && columns.map((column, index) => (
        <div key={index} className="focus-groups-column">
          {column.map((group) => (
            <FocusGroupCard
              key={group.id}
              group={group}
              tasks={tasksByGroup.get(group.id) || []}
              enlarged={enlarged?.id === group.id}
              renderTask={renderTask}
              onAddTask={onAddTask}
              onToggleEnlarged={onToggleEnlarged}
              onHide={onHide}
              onDropTask={onDropTask}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export default FocusGroupsView;
