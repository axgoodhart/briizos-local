import { useState, useEffect, useCallback } from 'react';
import logger from '../lib/logger';

// AI breakdown still needs Electron main process
const api = typeof window !== 'undefined' && window.api ? window.api : {};
const hasApi = typeof window !== 'undefined' && window.api;

// Each task has equal weight; subtasks split their parent's weight evenly.
export function computeTaskStats(tasks) {
  const total = tasks.length;
  if (total === 0) return { total: 0, completed: 0, pending: 0, progressPercent: 0 };

  const taskWeight = 100 / total;
  let percent = 0;
  let completed = 0;

  for (const task of tasks) {
    if (task.status === 'completed') {
      completed++;
      percent += taskWeight;
    } else if (task.subtasks && task.subtasks.length > 0) {
      const subtaskWeight = taskWeight / task.subtasks.length;
      for (const sub of task.subtasks) {
        if (sub.status === 'completed') {
          percent += subtaskWeight;
        }
      }
    }
  }

  return {
    total,
    completed,
    pending: total - completed,
    progressPercent: Math.round(percent)
  };
}

export function getSubtaskProgress(task) {
  if (!task.subtasks || task.subtasks.length === 0) {
    return null;
  }

  const completed = task.subtasks.filter(s => s.status === 'completed').length;
  const total = task.subtasks.length;
  const percent = Math.round((completed / total) * 100);

  return { completed, total, percent };
}

export function useTasks() {
  const [tasks, setTasks] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isBreakingDown, setIsBreakingDown] = useState(false);

  const fetchTasks = useCallback(async () => {
    try {
      const rows = await api.localData.tasks.list();
      setTasks(rows || []);
    } catch (error) {
      logger.error('ui', 'Failed to load local tasks', error?.message);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Re-query after committed task-domain changes.
  useEffect(() => {
    fetchTasks();
    return api.localData.onChanged((change) => {
      if (change?.domains?.includes('tasks')) fetchTasks();
    });
  }, [fetchTasks]);

  // Add a new task
  const addTask = useCallback(async (title, options = {}) => {
    try {
      const result = await api.localData.tasks.create({
        title,
        description: options.description || '',
        status: options.status || 'pending',
        priority: options.priority || 'normal',
        dueAt: options.dueAt || null,
        automated: !!options.automated,
        projectId: options.projectId || null,
        islandProjectId: options.islandProjectId || null,
        sourceKey: options.sourceKey || null,
        focusGroupId: options.focusGroupId || null, // null = sorted by the AI
      });
      return result.row.id;
    } catch (error) {
      logger.error('ui', 'Failed to add task', error?.message);
      throw error;
    }
  }, []);

  // Add a subtask to a parent task
  const addSubtask = useCallback(async (parentId, title, options = {}) => {
    try {
      const parent = await api.localData.tasks.get(parentId);
      const result = await api.localData.tasks.steps.create(parentId, {
        title,
        status: options.status || 'pending',
        position: options.position ?? parent?.subtasks?.length ?? 0,
      });
      return result.row.id;
    } catch (error) {
      logger.error('ui', 'Failed to add subtask', error?.message);
      throw error;
    }
  }, []);

  // Add multiple subtasks at once (used by AI breakdown)
  const addSubtasks = useCallback(async (parentId, subtasks) => {
    try {
      if (!subtasks.length) return [];
      const result = await api.localData.tasks.steps.createMany(parentId, subtasks.map((subtask) => ({
        title: subtask.title,
        status: subtask.status || 'pending',
      })));
      return result.rows.map((row) => row.id);
    } catch (error) {
      logger.error('ui', 'Failed to add subtasks', error?.message);
      throw error;
    }
  }, []);

  // Update a task
  const updateTask = useCallback(async (id, updates) => {
    try {
      if (updates._parentId) {
        const parent = await api.localData.tasks.get(updates._parentId);
        const step = parent?.subtasks?.find((candidate) => candidate.id === id);
        if (!step) throw new Error('Task step not found');
        const patch = {};
        if (updates.title !== undefined) patch.title = updates.title;
        if (updates.status !== undefined) patch.status = updates.status;
        if (updates.position !== undefined) patch.position = updates.position;
        await api.localData.tasks.steps.update(id, step.revision, patch);
        return;
      }
      const current = await api.localData.tasks.get(id);
      if (!current) throw new Error('Task not found');
      const patch = {};
      ['title', 'description', 'status', 'priority', 'dueAt', 'automated', 'projectId', 'islandProjectId'].forEach((key) => {
        if (updates[key] !== undefined) patch[key] = updates[key];
      });
      if (Object.keys(patch).length) await api.localData.tasks.update(id, current.revision, patch);
    } catch (error) {
      logger.error('ui', 'Failed to update task', error?.message);
      throw error;
    }
  }, []);

  // Put a task in a focus group by hand; this is not an edit, so the task's revision stays
  const moveTaskToGroup = useCallback(async (id, focusGroupId) => {
    await api.localData.tasks.setFocusGroup(id, focusGroupId);
  }, []);

  // Toggle task completion (supports actions via parent_id)
  const toggleTask = useCallback(async (task) => {
    const newStatus = task.status === 'completed' ? 'pending' : 'completed';
    const updates = { status: newStatus };
    if (task.parent_id) {
      updates._parentId = task.parent_id;
    }
    await updateTask(task.id, updates);
    return newStatus;
  }, [updateTask]);

  // Delete a task or action (actions need parent ID)
  const deleteTask = useCallback(async (id, parentId = null) => {
    try {
      if (parentId) {
        const parent = await api.localData.tasks.get(parentId);
        const step = parent?.subtasks?.find((candidate) => candidate.id === id);
        if (step) await api.localData.tasks.steps.archive(id, step.revision);
      } else {
        const current = await api.localData.tasks.get(id);
        if (current) await api.localData.tasks.archive(id, current.revision);
      }
    } catch (error) {
      logger.error('ui', 'Failed to delete task', error?.message);
      throw error;
    }
  }, []);

  // Get a single task with its subtasks
  const getTask = useCallback(async (id) => {
    try {
      return await api.localData.tasks.get(id);
    } catch (error) {
      logger.error('ui', 'Failed to get task', error?.message);
      throw error;
    }
  }, []);

  // AI-powered task breakdown via LangGraph
  const breakdownTask = useCallback(async (taskId) => {
    if (!hasApi) return null;
    setIsBreakingDown(true);
    try {
      const { automateTask } = await import('../lib/taskAutomation');
      const result = await automateTask(taskId);
      return result;
    } catch (error) {
      logger.error('ui', 'Failed to breakdown task', error?.message);
      throw error;
    } finally {
      setIsBreakingDown(false);
    }
  }, []);

  const getTaskStats = useCallback(() => computeTaskStats(tasks), [tasks]);

  return {
    tasks,
    isLoading,
    isBreakingDown,
    fetchTasks,
    addTask,
    addSubtask,
    addSubtasks,
    updateTask,
    moveTaskToGroup,
    toggleTask,
    deleteTask,
    getTask,
    breakdownTask,
    getTaskStats,
    getSubtaskProgress
  };
}

export default useTasks;
