import { useCallback, useEffect, useState } from 'react';
import logger from '../lib/logger';
import { ACCENTS } from '../components/islands/catalog';

export const FOCUS_GROUP_SWATCHES = ACCENTS.map((accent) => accent.hex.toLowerCase());

const groupsApi = () => window.api?.localData?.tasks?.focusGroups;

export function useFocusGroups() {
  const [groups, setGroups] = useState([]);
  const [status, setStatus] = useState('loading'); // loading | ready | failed

  const fetchGroups = useCallback(async () => {
    try {
      setGroups((await groupsApi().list()) || []);
      setStatus('ready');
    } catch (error) {
      setStatus((current) => (current === 'ready' ? current : 'failed')); // a list already shown stays up
      logger.error('tasks.focus', 'The focus groups could not be loaded, so the Focus Groups view cannot show them for now. Tasks are unaffected and still listed under Everything.', {
        problem: error?.message,
      });
    }
  }, []);

  useEffect(() => {
    fetchGroups();
    return window.api.localData.onChanged((change) => {
      if (change?.domains?.includes('focusGroups')) fetchGroups();
    });
  }, [fetchGroups]);

  // The newest saved copy is read first so a quick second change is not refused as out of date.
  const latest = useCallback(async (group) => {
    const current = (await groupsApi().list()).find((candidate) => candidate.id === group.id);
    if (!current) throw new Error('This focus group no longer exists');
    return current;
  }, []);

  const change = useCallback(
    async (group, patch) => groupsApi().update(group.id, (await latest(group)).revision, patch),
    [latest],
  );

  const createGroup = useCallback(async (name) => {
    const used = new Set(groups.map((group) => group.color));
    const color = FOCUS_GROUP_SWATCHES.find((hex) => !used.has(hex))
      || FOCUS_GROUP_SWATCHES[groups.length % FOCUS_GROUP_SWATCHES.length];
    try {
      const { row } = await groupsApi().create({ name, color });
      logger.info('tasks.focus', `Focus group “${row.name}” was created and is shown in the Focus Groups view. New tasks can now be sorted into it by the AI model; existing tasks stay where they are unless you drag them over.`, {
        groupId: row.id, color: row.color,
      });
      return row;
    } catch (error) {
      logger.error('tasks.focus', `Focus group “${name}” could not be created. The existing groups and tasks are unchanged.`, {
        problem: error?.message,
      });
      return null;
    }
  }, [groups]);

  const renameGroup = useCallback(async (group, name) => {
    try {
      await change(group, { name });
      logger.info('tasks.focus', `Focus group “${group.name}” was renamed to “${name}”. Its tasks, colour and on/off choice are unchanged.`, {
        groupId: group.id,
      });
    } catch (error) {
      logger.error('tasks.focus', `Focus group “${group.name}” could not be renamed, so it keeps its name.`, {
        groupId: group.id, attemptedName: name, problem: error?.message,
      });
    }
  }, [change]);

  const recolorGroup = useCallback(async (group, color) => {
    try {
      await change(group, { color });
      logger.info('tasks.focus', `Focus group “${group.name}” now uses the colour ${color}. Nothing else about the group or its tasks changed.`, {
        groupId: group.id, previousColor: group.color,
      });
    } catch (error) {
      logger.error('tasks.focus', `The colour of focus group “${group.name}” could not be changed, so it keeps ${group.color}.`, {
        groupId: group.id, attemptedColor: color, problem: error?.message,
      });
    }
  }, [change]);

  const setGroupVisible = useCallback(async (group, visible) => {
    try {
      await change(group, { visible });
      logger.info('tasks.focus', visible
        ? `Focus group “${group.name}” is shown again in the Focus Groups view.`
        : `Focus group “${group.name}” is hidden from the Focus Groups view. Its tasks are unchanged and still appear under Everything and Today, and new tasks can still be sorted into it.`, {
        groupId: group.id,
      });
    } catch (error) {
      logger.error('tasks.focus', `Focus group “${group.name}” could not be ${visible ? 'shown' : 'hidden'}, so it stays as it was.`, {
        groupId: group.id, problem: error?.message,
      });
    }
  }, [change]);

  const deleteGroup = useCallback(async (group) => {
    try {
      const result = await groupsApi().archive(group.id, (await latest(group)).revision);
      const fallback = groups.find((candidate) => candidate.id === result.fallbackGroupId);
      logger.info('tasks.focus', `Focus group “${group.name}” was deleted${result.movedTasks ? ` and its ${result.movedTasks} task${result.movedTasks === 1 ? '' : 's'} moved to “${fallback?.name || 'the catch-all group'}”` : ''}. No task was deleted.`, {
        groupId: group.id, movedTasks: result.movedTasks,
      });
    } catch (error) {
      logger.error('tasks.focus', `Focus group “${group.name}” could not be deleted. The group and its tasks are unchanged.`, {
        groupId: group.id, problem: error?.message,
      });
    }
  }, [groups, latest]);

  return { groups, status, createGroup, renameGroup, recolorGroup, setGroupVisible, deleteGroup };
}

export default useFocusGroups;
