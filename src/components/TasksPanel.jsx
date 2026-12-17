import { useMemo, useState } from 'react';
import { useTasks, computeTaskStats } from '../hooks/useTasks';
import { useDeckMaker } from '../hooks/useDeckMaker';
import { useFocusGroups } from '../hooks/useFocusGroups';
import { useTasksPanelView, TASK_VIEWS } from '../hooks/useTasksPanelView';
import { useTodayTasks } from '../hooks/useTodayTasks';
import { updateTask as updateLocalTask } from '../lib/localTasks';
import { automateTask } from '../lib/taskAutomation';
import logger from '../lib/logger';
import PhantomSection from './PhantomSection';
import BriizifySection from './briizify/BriizifySection';
import TaskItem from './tasks/TaskItem';
import FocusGroupsView from './tasks/FocusGroupsView';
import FocusGroupsMenu from './tasks/FocusGroupsMenu';

function TasksPanel() {
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [briizifyFocused, setBriizifyFocused] = useState(false);
  const [openCards, setOpenCards] = useState(new Set());
  const [closingCards, setClosingCards] = useState(new Set());
  const [newDeckGoal, setNewDeckGoal] = useState('');
  const [deckAnswer, setDeckAnswer] = useState('');
  const [automatingTasks, setAutomatingTasks] = useState(new Set());
  const [groupsMenuOpen, setGroupsMenuOpen] = useState(false);

  // AI Deck Maker (Phase 2, ActionDeck port): goal → optional clarifying
  // question → parent task + subtasks. Auto-open the new deck when done.
  const deckMaker = useDeckMaker({
    onDeckCreated: (taskId) => setOpenCards((prev) => new Set([...prev, taskId])),
  });

  const {
    tasks,
    isLoading,
    isBreakingDown,
    addTask,
    addSubtask,
    moveTaskToGroup,
    toggleTask,
    deleteTask,
    breakdownTask,
  } = useTasks();
  const {
    groups, status: groupsStatus, createGroup, renameGroup, recolorGroup, setGroupVisible, deleteGroup,
  } = useFocusGroups();
  const { view, enlargedGroupId, setView, setEnlargedGroup } = useTasksPanelView();
  const todayTasks = useTodayTasks(tasks);
  const stats = computeTaskStats(tasks);

  // A task still waiting to be sorted is listed in the fallback group.
  const tasksByGroup = useMemo(() => {
    const fallbackId = groups.find((group) => group.is_fallback)?.id;
    const map = new Map(groups.map((group) => [group.id, []]));
    tasks.forEach((task) => (map.get(task.focus_group_id) || map.get(fallbackId))?.push(task));
    return map;
  }, [tasks, groups]);

  // Add a new task; with no group chosen it is placed in one in the background
  const handleAddTask = async (e) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;

    try {
      await addTask(title);
      setNewTaskTitle('');
      logger.info('tasks', `“${title}” was added. It is marked “sorting…” until it has been placed in a focus group; the placement is logged when it happens.`);
    } catch (error) {
      logger.error('ui', 'Failed to add task', error?.message);
    }
  };

  // Add a task from a group card's own "+"
  const handleAddGroupTask = async (title, group) => {
    try {
      await addTask(title, { focusGroupId: group.id });
      logger.info('tasks.focus', `“${title}” was added straight to “${group.name}”. No AI request was made because the group was chosen by hand.`, {
        groupId: group.id,
      });
      return true;
    } catch (error) {
      logger.error('tasks.focus', `“${title}” could not be added to “${group.name}”. Nothing was saved.`, {
        groupId: group.id, problem: error?.message,
      });
      return false;
    }
  };

  // Move a task dropped on another group card
  const handleMoveTask = async (taskId, group) => {
    const task = tasks.find((candidate) => candidate.id === taskId);
    if (!task || task.focus_group_id === group.id) return;
    const from = groups.find((candidate) => candidate.id === task.focus_group_id);
    try {
      await moveTaskToGroup(taskId, group.id);
      logger.info('tasks.focus', `“${task.title}” was moved ${from ? `from “${from.name}” ` : ''}to “${group.name}” by hand. It stays there: a task placed by hand is never re-sorted by the AI model.`, {
        taskId, from: from?.name || null, to: group.name,
      });
    } catch (error) {
      logger.error('tasks.focus', `“${task.title}” could not be moved to “${group.name}”, so it stays where it was.`, {
        taskId, problem: error?.message,
      });
    }
  };

  // Start an AI deck from a goal
  const handleStartDeck = async (e) => {
    e.preventDefault();
    const goal = newDeckGoal.trim();
    if (!goal) return;
    setNewDeckGoal('');
    await deckMaker.startDeck(goal);
  };

  // Answer the deck maker's clarifying question
  const handleAnswerDeck = async (e) => {
    e.preventDefault();
    const answer = deckAnswer.trim();
    if (!answer) return;
    setDeckAnswer('');
    await deckMaker.answerClarification(answer);
  };

  // Add a subtask; true tells the row to close its form
  const handleAddSubtask = async (parentId, title) => {
    try {
      await addSubtask(parentId, title);
      return true;
    } catch (error) {
      logger.error('ui', 'Failed to add subtask', error?.message);
      return false;
    }
  };

  // Toggle task completion
  const handleToggleTask = async (task) => {
    try {
      await toggleTask(task);
    } catch (error) {
      logger.error('ui', 'Failed to update task', error?.message);
    }
  };

  // Delete a task or action
  const handleDeleteTask = async (task, parentId = null) => {
    try {
      await deleteTask(task.id, parentId);
    } catch (error) {
      logger.error('ui', 'Failed to delete task', error?.message);
    }
  };

  // AI breakdown a task
  const handleBreakdownTask = async (task) => {
    try {
      await breakdownTask(task.id);
    } catch (error) {
      logger.error('ui', 'Failed to breakdown task', error?.message);
    }
  };

  // Automate a task — flag it and determine next action
  const handleAutomate = async (task) => {
    if (automatingTasks.has(task.id)) return;

    setAutomatingTasks(prev => new Set([...prev, task.id]));
    try {
      // Flag the task — the local task change notification starts automation.
      await automateTask(task.id);
      // Open the card so the user can watch progress in the log
      setOpenCards(prev => new Set([...prev, task.id]));
    } catch (error) {
      logger.error('ui', 'Failed to automate task', error?.message);
    } finally {
      setAutomatingTasks(prev => { const next = new Set(prev); next.delete(task.id); return next; });
    }
  };

  // Toggle dropdown card with close animation
  const toggleCard = (taskId) => {
    if (openCards.has(taskId)) {
      // Start closing animation
      setClosingCards(prev => new Set([...prev, taskId]));
      setTimeout(() => {
        setOpenCards(prev => { const next = new Set(prev); next.delete(taskId); return next; });
        setClosingCards(prev => { const next = new Set(prev); next.delete(taskId); return next; });
      }, 200);
    } else {
      setOpenCards(prev => new Set([...prev, taskId]));
    }
  };

  // Cycle task status: created → active → deferred → created
  const cycleStatus = async (task) => {
    const order = ['running', 'active', 'deferred'];
    const current = order.indexOf(task.status);
    const next = order[(current + 1) % order.length];
    try {
      await updateLocalTask(task.id, { status: next });
    } catch (error) {
      logger.error('ui', 'Failed to update status', error?.message);
    }
  };

  const renderTask = (task, { draggable = false } = {}) => (
    <TaskItem
      key={task.id}
      task={task}
      cardOpen={openCards.has(task.id)}
      cardClosing={closingCards.has(task.id)}
      breakingDown={isBreakingDown}
      automating={automatingTasks.has(task.id)}
      sorting={task.focus_group_id == null}
      draggable={draggable}
      onToggleCard={toggleCard}
      onToggle={handleToggleTask}
      onDelete={handleDeleteTask}
      onBreakdown={handleBreakdownTask}
      onAutomate={handleAutomate}
      onCycleStatus={cycleStatus}
      onAddSubtask={handleAddSubtask}
    />
  );

  const renderList = (list, emptyText) => (
    <div className="tasks-section">
      {list.length === 0
        ? <div className="task-item empty">{emptyText}</div>
        : list.map((task) => renderTask(task))}
    </div>
  );

  // A second click on the Focus Groups tab opens its list of groups
  const selectView = (id) => {
    if (id === 'focus' && view === 'focus') {
      setGroupsMenuOpen((open) => !open);
      return;
    }
    setGroupsMenuOpen(false);
    setView(id);
  };

  // One group filling the view would hide a group just switched on, and cannot itself be hidden
  const showOrHideGroup = (group, visible) => {
    if (enlargedGroupId && (visible || enlargedGroupId === group.id)) setEnlargedGroup(null);
    setGroupVisible(group, visible);
  };

  const removeGroup = (group) => {
    if (enlargedGroupId === group.id) setEnlargedGroup(null);
    deleteGroup(group);
  };

  // Main tasks panel UI
  return (
    <div className={`panel tasks-panel ${briizifyFocused ? 'briizify-focused' : ''}`}>
      <div className="panel-header">
        <span>Tasks</span>
        <div className="panel-header-actions">
          <span className="task-progress-label">{stats.completed}/{stats.total}</span>
        </div>
      </div>
      <div className="panel-content">
        <div id="task-inputs">
        {/* Add Task Input */}
        <form onSubmit={handleAddTask} className="task-input-form">
          <input
            type="text"
            className="task-input"
            placeholder="Add a task..."
            value={newTaskTitle}
            onChange={(e) => setNewTaskTitle(e.target.value)}
          />
          <button
            type="submit"
            className="task-add-btn"
            disabled={!newTaskTitle.trim()}
          >
            +
          </button>
        </form>

        {/* New Deck (AI): goal → optional clarifying question → deck */}
        <form onSubmit={handleStartDeck} className="deck-input-form">
          <input
            type="text"
            className="task-input deck-input"
            placeholder="New deck: describe a goal…"
            value={newDeckGoal}
            onChange={(e) => setNewDeckGoal(e.target.value)}
            disabled={deckMaker.status !== 'idle'}
          />
          <button
            type="submit"
            className="task-add-btn deck-add-btn"
            disabled={!newDeckGoal.trim() || deckMaker.status !== 'idle'}
            title="AI builds a deck of tasks from this goal"
          >
            {deckMaker.isWorking ? '…' : '✦'}
          </button>
        </form>
        </div>
        {deckMaker.status === 'thinking' && (
          <div className="deck-status">Building deck…</div>
        )}
        {deckMaker.status === 'creating' && (
          <div className="deck-status">Creating tasks…</div>
        )}
        {deckMaker.status === 'clarifying' && (
          <div className="deck-clarify">
            <div className="deck-clarify-question">{deckMaker.question}</div>
            <form onSubmit={handleAnswerDeck} className="deck-clarify-form">
              <input
                type="text"
                className="task-input"
                placeholder="Your answer…"
                value={deckAnswer}
                onChange={(e) => setDeckAnswer(e.target.value)}
                autoFocus
              />
              <button type="submit" className="task-add-btn" disabled={!deckAnswer.trim()}>
                →
              </button>
              <button type="button" className="deck-cancel-btn" onClick={deckMaker.cancelDeck} title="Cancel deck">
                ✕
              </button>
            </form>
          </div>
        )}
        {deckMaker.error && <div className="deck-error">{deckMaker.error}</div>}

        {/* Overall Progress */}
        {stats.total > 0 && (
          <div className="overall-progress">
            <div className="progress-bar-container">
              <div
                className="progress-bar-fill"
                style={{ width: `${stats.progressPercent}%` }}
              />
            </div>
            <span className="progress-percent">{stats.progressPercent}%</span>
          </div>
        )}

        {/* Views: Everything · Focus Groups · Today */}
        <div
          className="tasks-views"
          onKeyDown={(e) => { if (e.key === 'Escape') setGroupsMenuOpen(false); }}
        >
          <div className="tasks-view-tabs" role="tablist">
            {TASK_VIEWS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={view === entry.id}
                aria-expanded={entry.id === 'focus' ? groupsMenuOpen : undefined}
                className={`tasks-view-tab${view === entry.id ? ' active' : ''}${entry.id === 'focus' ? ' has-menu' : ''}`}
                title={entry.id === 'focus' && view === 'focus' ? 'Choose which groups are shown' : undefined}
                onClick={() => selectView(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <div className="tasks-view-stage">
            {groupsMenuOpen && (
              <>
                <div className="focus-groups-backdrop" onClick={() => setGroupsMenuOpen(false)} />
                <FocusGroupsMenu
                  groups={groups}
                  tasksByGroup={tasksByGroup}
                  onSetVisible={showOrHideGroup}
                  onRename={renameGroup}
                  onRecolor={recolorGroup}
                  onDelete={removeGroup}
                  onCreate={createGroup}
                />
              </>
            )}

            <div className="tasks-view-body" role="tabpanel">
              {isLoading ? (
                <div className="tasks-section">
                  <div className="task-item loading">Loading tasks...</div>
                </div>
              ) : view === 'focus' && groupsStatus !== 'ready' ? (
                <div className="tasks-section">
                  {groupsStatus === 'failed'
                    ? <div className="task-item empty">Focus groups could not be loaded</div>
                    : <div className="task-item loading">Loading tasks...</div>}
                </div>
              ) : view === 'focus' ? (
                <FocusGroupsView
                  groups={groups}
                  tasksByGroup={tasksByGroup}
                  enlargedGroupId={enlargedGroupId}
                  renderTask={renderTask}
                  onAddTask={handleAddGroupTask}
                  onToggleEnlarged={(group) => setEnlargedGroup(enlargedGroupId === group.id ? null : group)}
                  onHide={(group) => showOrHideGroup(group, false)}
                  onDropTask={handleMoveTask}
                />
              ) : view === 'today' ? (
                renderList(todayTasks, 'Nothing for today')
              ) : (
                renderList(tasks, 'No tasks yet')
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Prioritize with briizify — setup drawer + docked priorifact,
          with its corner tab pinned bottom-right over the Phantom row */}
      <BriizifySection
        onFocusedChange={setBriizifyFocused}
      />

      <PhantomSection />
    </div>
  );
}

export default TasksPanel;
