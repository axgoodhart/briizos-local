import { useEffect, useMemo, useState } from 'react';
import { isoDay } from '../components/islands/util';
import { usePlacements } from './usePlacements';

const END_OF_DAY = 1440; // sorts tasks that are only due today after the scheduled ones

function useToday() {
  const [today, setToday] = useState(() => isoDay());
  useEffect(() => {
    const now = new Date();
    const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(() => setToday(isoDay()), nextDay - now);
    return () => clearTimeout(timer);
  }, [today]);
  return today;
}

/** Tasks on today's calendar in start-time order, then tasks due today. */
export function useTodayTasks(tasks) {
  const today = useToday();
  const { placements } = usePlacements({ dateFrom: today, dateTo: today });

  return useMemo(() => {
    const startByTask = new Map();
    placements.forEach((row) => {
      if (!startByTask.has(row.ref_id)) startByTask.set(row.ref_id, row.start_minute); // rows arrive earliest first
    });
    const dueToday = (task) => task.due_at != null && isoDay(task.due_at) === today;
    return tasks
      .filter((task) => startByTask.has(task.id) || dueToday(task))
      .sort((a, b) => (startByTask.get(a.id) ?? END_OF_DAY) - (startByTask.get(b.id) ?? END_OF_DAY));
  }, [tasks, placements, today]);
}

export default useTodayTasks;
