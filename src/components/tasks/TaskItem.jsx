import { useState } from 'react';
import { getSubtaskProgress } from '../../hooks/useTasks';

export const TASK_DRAG_TYPE = 'application/x-briizos-task';

const getStatusLabel = (status) => {
  switch (status) {
    case 'active': return 'active';
    case 'deferred': return 'deferred';
    case 'completed': return 'completed';
    default: return 'created';
  }
};

const getStatusColor = (status) => {
  switch (status) {
    case 'active': return '#00ff9f';
    case 'deferred': return '#ffc107';
    case 'completed': return '#4caf50';
    default: return '#bd00ff';
  }
};

const getPriorityColor = (priority) => {
  switch (priority) {
    case 'high': return '#ff6b6b';
    case 'low': return '#4caf50';
    default: return '#ffc107';
  }
};

function TaskLog({ entries }) {
  if (!entries.length) return <div className="task-card-log-empty">No activity yet</div>;
  return entries.map((entry, i) => {
    const time = entry.timestamp ? new Date(entry.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    return (
      <div key={i} className={`task-card-log-entry task-card-log-${entry.type || 'status'}`}>
        <span className="task-card-log-time">{time}</span>
        <span className="task-card-log-msg">{entry.message || ''}</span>
      </div>
    );
  });
}

/** One task row with its dropdown detail card; shared by every Tasks panel view. */
function TaskItem({
  task,
  cardOpen,
  cardClosing,
  breakingDown,
  automating,
  sorting,
  draggable,
  onToggleCard,
  onToggle,
  onDelete,
  onBreakdown,
  onAutomate,
  onCycleStatus,
  onAddSubtask,
}) {
  const [addingSubtask, setAddingSubtask] = useState(false);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
  const hasSubtasks = task.subtasks && task.subtasks.length > 0;
  const subtaskProgress = getSubtaskProgress(task);
  const displayId = (task.id || '').replace('tasks-', '');

  const submitSubtask = async (e) => {
    e.preventDefault();
    const title = newSubtaskTitle.trim();
    if (!title) return;
    if (await onAddSubtask(task.id, title)) {
      setNewSubtaskTitle('');
      setAddingSubtask(false);
    }
  };

  // Kept from window, where the panel layout's react-dnd would cancel a drag it did not start
  const startDrag = (e) => {
    e.stopPropagation();
    e.dataTransfer.setData(TASK_DRAG_TYPE, task.id);
    e.dataTransfer.effectAllowed = 'move';
  };

  return (
    <div className="task-item-container">
      {/* Task row */}
      <div
        className={`task-item ${task.status === 'completed' ? 'completed' : 'pending'} ${hasSubtasks ? 'has-subtasks' : ''} ${subtaskProgress && subtaskProgress.completed === subtaskProgress.total ? 'deck-complete' : ''} ${cardOpen ? 'card-open' : ''} ${sorting ? 'is-sorting' : ''}`}
        onClick={() => onToggleCard(task.id)}
        draggable={draggable || undefined}
        onDragStart={draggable ? startDrag : undefined}
      >
        <span className={`task-expand-btn ${cardOpen ? 'card-active' : ''}`}>
          {cardOpen ? '▼' : '▶'}
        </span>

        <input
          type="checkbox"
          checked={task.status === 'completed'}
          onChange={() => onToggle(task)}
          onClick={(e) => e.stopPropagation()}
        />
        <span
          className="priority-dot"
          style={{ backgroundColor: getPriorityColor(task.priority) }}
          title={`Priority: ${task.priority}`}
        />
        <span className={`task-name ${task.status === 'completed' ? 'done' : ''}`}>
          {task.title}
        </span>

        <span className="task-row-end">
          {sorting && <span className="task-sorting-note">sorting…</span>}
          {subtaskProgress && (
            <span className="subtask-progress-badge" title={`${subtaskProgress.percent}% of this deck done`}>
              {subtaskProgress.completed} / {subtaskProgress.total}
            </span>
          )}
          <button
            className="task-row-delete"
            onClick={(e) => { e.stopPropagation(); onDelete(task); }}
            title="Delete task"
          >&times;</button>
        </span>
      </div>

      {/* Dropdown detail card */}
      {cardOpen && (
        <div className={`task-card ${cardClosing ? 'closing' : ''}`}>
          {/* Header */}
          <div className="task-card-header">Task ID #{displayId}</div>

          {/* Detail grid */}
          <div className="task-card-grid">

            <span className="task-card-label">ToDo</span>
            <div className="task-card-value">
              {hasSubtasks && (
                <div className="task-card-actions-list">
                  {task.subtasks.map(subtask => (
                    <div key={subtask.id} className="task-card-action-item">
                      <input
                        type="checkbox"
                        checked={subtask.status === 'completed'}
                        onChange={() => onToggle(subtask)}
                      />
                      <span
                        className="priority-dot"
                        style={{ backgroundColor: getPriorityColor(subtask.priority) }}
                      />
                      <span className={subtask.status === 'completed' ? 'done' : ''}>
                        {subtask.title}
                      </span>
                      <button
                        className="task-card-action-delete"
                        onClick={(e) => { e.stopPropagation(); onDelete(subtask, task.id); }}
                        title="Remove"
                      >&times;</button>
                    </div>
                  ))}
                </div>
              )}
              {addingSubtask ? (
                <form
                  className="task-card-add-subtask-form"
                  onSubmit={submitSubtask}
                >
                  <input
                    type="text"
                    className="task-card-subtask-input"
                    placeholder="Add action..."
                    value={newSubtaskTitle}
                    onChange={(e) => setNewSubtaskTitle(e.target.value)}
                    autoFocus
                  />
                  <button type="submit" className="task-card-subtask-submit" disabled={!newSubtaskTitle.trim()}>+</button>
                  <button type="button" className="task-card-subtask-cancel" onClick={() => { setAddingSubtask(false); setNewSubtaskTitle(''); }}>&#x2715;</button>
                </form>
              ) : (
                <button
                  className="task-card-add-action-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    setAddingSubtask(true);
                    setNewSubtaskTitle('');
                  }}
                >+ Add action</button>
              )}
            </div>
          </div>

          {/* Task log */}
          <div className="task-card-log-section">
            <div className="task-card-log-header">Task Log</div>
            <div className="task-card-log">
              <TaskLog entries={task.taskLog || []} />
            </div>
          </div>


          {/* Status toggle bar */}
          <button
            className="task-card-status-bar"
            onClick={(e) => {
              e.stopPropagation();
              onCycleStatus(task);
            }}
            title="Click to cycle status"
          >
            <span className="task-card-status-label">STATUS:</span>
            <span
              className="task-card-status-value"
              style={{ color: getStatusColor(task.status) }}
            >
              {getStatusLabel(task.status)}
            </span>
          </button>

          {/* Action buttons row */}
          <div className="task-card-buttons">
            <button
              className={`task-card-btn task-card-btn-plan ${breakingDown ? 'loading' : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                onBreakdown(task);
              }}
              title="Help me plan"
              disabled={breakingDown}
            >
              <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M12,15.5A3.5,3.5 0 0,1 8.5,12A3.5,3.5 0 0,1 12,8.5A3.5,3.5 0 0,1 15.5,12A3.5,3.5 0 0,1 12,15.5M19.43,12.97C19.47,12.65 19.5,12.33 19.5,12C19.5,11.67 19.47,11.34 19.43,11L21.54,9.37C21.73,9.22 21.78,8.95 21.66,8.73L19.66,5.27C19.54,5.05 19.27,4.96 19.05,5.05L16.56,6.05C16.04,5.66 15.5,5.32 14.87,5.07L14.5,2.42C14.46,2.18 14.25,2 14,2H10C9.75,2 9.54,2.18 9.5,2.42L9.13,5.07C8.5,5.32 7.96,5.66 7.44,6.05L4.95,5.05C4.73,4.96 4.46,5.05 4.34,5.27L2.34,8.73C2.21,8.95 2.27,9.22 2.46,9.37L4.57,11C4.53,11.34 4.5,11.67 4.5,12C4.5,12.33 4.53,12.65 4.57,12.97L2.46,14.63C2.27,14.78 2.21,15.05 2.34,15.27L4.34,18.73C4.46,18.95 4.73,19.04 4.95,18.95L7.44,17.94C7.96,18.34 8.5,18.68 9.13,18.93L9.5,21.58C9.54,21.82 9.75,22 10,22H14C14.25,22 14.46,21.82 14.5,21.58L14.87,18.93C15.5,18.67 16.04,18.34 16.56,17.94L19.05,18.95C19.27,19.04 19.54,18.95 19.66,18.73L21.66,15.27C21.78,15.05 21.73,14.78 21.54,14.63L19.43,12.97Z" /></svg>
            </button>
            <button
              className="task-card-btn task-card-btn-done"
              onClick={(e) => {
                e.stopPropagation();
                onToggle(task);
              }}
              title="Mark finished"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M9,20.42L2.79,14.21L5.62,11.38L9,14.77L18.88,4.88L21.71,7.71L9,20.42Z" /></svg>
            </button>
            <button
              className="task-card-btn task-card-btn-delete"
              onClick={(e) => { e.stopPropagation(); onDelete(task); }}
              title="Delete"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M19,6.41L17.59,5L12,10.59L6.41,5L5,6.41L10.59,12L5,17.59L6.41,19L12,13.41L17.59,19L19,17.59L13.41,12L19,6.41Z" /></svg>
            </button>
            <button
              className={`task-card-btn task-card-btn-automate ${automating ? 'loading' : ''}`}
              onClick={(e) => { e.stopPropagation(); onAutomate(task); }}
              title="Automate"
              disabled={automating}
            >
              <svg viewBox="0 0 24 24" fill="currentColor" width="18" height="18"><path d="M12,2A2,2 0 0,1 14,4C14,4.74 13.6,5.39 13,5.73V7H15A2,2 0 0,1 17,9V15A2,2 0 0,1 15,17H9A2,2 0 0,1 7,15V9A2,2 0 0,1 9,7H11V5.73C10.4,5.39 10,4.74 10,4A2,2 0 0,1 12,2M12,4A1,1 0 0,0 11,5A1,1 0 0,0 12,6A1,1 0 0,0 13,5A1,1 0 0,0 12,4M9,9V15H15V9H9M11,11H13V13H11V11Z" /></svg>
            </button>
          </div>



        </div>
      )}
    </div>
  );
}

export default TaskItem;
