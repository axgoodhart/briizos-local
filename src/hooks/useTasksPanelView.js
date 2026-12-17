import { useCallback, useEffect, useRef, useState } from 'react';
import logger from '../lib/logger';

// ==== TASKS PANEL VIEWS ====
export const TASK_VIEWS = [
  { id: 'everything', label: 'Everything' },
  { id: 'focus', label: 'Focus Groups' },
  { id: 'today', label: 'Today' },
];
const SETTING_KEY = 'tasks_panel_view';
const DEFAULT_STATE = { view: 'everything', enlargedGroupId: null };

/** Which view the Tasks panel shows and which group fills it, remembered between launches. */
export function useTasksPanelView() {
  const [state, setState] = useState(DEFAULT_STATE);
  const stateRef = useRef(DEFAULT_STATE);
  const touchedRef = useRef(false); // a choice made before the saved one loads wins

  useEffect(() => {
    let active = true;
    Promise.resolve(window.api?.localData?.settings?.get(SETTING_KEY)).then((saved) => {
      if (!active || touchedRef.current || !saved?.value) return;
      const next = { ...DEFAULT_STATE, ...saved.value };
      stateRef.current = next;
      setState(next);
    }).catch((error) => {
      logger.warn('tasks.view', 'The Tasks panel view from last time could not be read, so the panel opened on Everything. Tasks and focus groups are unaffected.', {
        problem: error?.message,
      });
    });
    return () => { active = false; };
  }, []);

  const update = useCallback((changes, what) => {
    const next = { ...stateRef.current, ...changes };
    if (next.view === stateRef.current.view && next.enlargedGroupId === stateRef.current.enlargedGroupId) return;
    touchedRef.current = true;
    stateRef.current = next;
    setState(next);
    Promise.resolve(window.api?.localData?.settings?.set(SETTING_KEY, next)).then(() => {
      logger.info('tasks.view', `${what} This is remembered for the next time the Tasks panel opens.`, { saved: next });
    }).catch((error) => {
      logger.warn('tasks.view', `${what} It applies now but could not be saved, so the panel may reopen as it was before.`, {
        attempted: next, problem: error?.message,
      });
    });
  }, []);

  const setView = useCallback((view) => {
    const label = TASK_VIEWS.find((entry) => entry.id === view)?.label || view;
    update({ view }, `The Tasks panel now shows the ${label} view.`);
  }, [update]);

  const setEnlargedGroup = useCallback((group) => {
    update({ enlargedGroupId: group?.id || null }, group
      ? `Focus group “${group.name}” now fills the Focus Groups view; the other groups are out of sight until it is put back.`
      : 'The Focus Groups view shows every switched-on group again.');
  }, [update]);

  return { view: state.view, enlargedGroupId: state.enlargedGroupId, setView, setEnlargedGroup };
}

export default useTasksPanelView;
