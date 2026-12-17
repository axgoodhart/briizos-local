/**
 * briizify-preview-mock — an in-memory window.api stand-in so the
 * Tasks Panel (and the briizify flow inside it) can be exercised in
 * a plain browser tab, no Electron required.
 *
 * Dev harness only: loaded exclusively by briizify-preview.html.
 * The mock "agent" reads the JSON payload briizify appends to its
 * prompt and answers with a deterministic priorifact (or one
 * clarifying question first, when ask_for_details is set).
 */

/* eslint-disable no-console */

function pad(value) { return String(value).padStart(2, '0'); }
const now = new Date();
const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const nowMinute = () => new Date().getHours() * 60 + new Date().getMinutes();

const listeners = new Set();
function notify(domains) {
  listeners.forEach((listener) => {
    try { listener({ domains, revision: Date.now() }); } catch { /* noop */ }
  });
}

let taskSeq = 10;
let placementSeq = 1;
let eventSeq = 1;
let groupSeq = 3;
const MOCK_SORT_MS = 900; // stands in for the AI sorter's answer time
const focusGroups = [
  { id: 'fg-1', name: 'Personal', color: '#8b7ad9', position: 0, visible: true, is_fallback: false, revision: 1 },
  { id: 'fg-2', name: 'Work', color: '#e0a352', position: 1, visible: true, is_fallback: false, revision: 1 },
  { id: 'fg-3', name: 'More', color: '#8a8f98', position: 2, visible: true, is_fallback: true, revision: 1 },
];
const tasksRows = [
  {
    id: 'task-1', title: 'Complete SHEIN Returns', description: '', status: 'pending', priority: 'high',
    focus_group_id: 'fg-1', focus_group_source: 'ai',
    revision: 1, due_at: null, subtasks: [
      { id: 'st-1', parent_id: 'task-1', title: 'Print label', status: 'pending', priority: 'medium' },
      { id: 'st-2', parent_id: 'task-1', title: 'Box items', status: 'pending', priority: 'medium' },
    ], taskLog: [],
  },
  {
    id: 'task-2', title: 'Get HD from Stephen', description: '', status: 'pending', priority: 'normal',
    focus_group_id: 'fg-3', focus_group_source: 'fallback',
    revision: 1, due_at: null, subtasks: [
      { id: 'st-3', parent_id: 'task-2', title: 'Text Stephen', status: 'pending', priority: 'medium' },
    ], taskLog: [],
  },
];

// Mock sorter: a task with no group lands in the fallback group after a short wait.
function sortSoon(row) {
  setTimeout(() => {
    if (row.focus_group_id) return;
    row.focus_group_id = focusGroups.find((group) => group.is_fallback).id;
    row.focus_group_source = 'fallback';
    notify(['tasks']);
  }, MOCK_SORT_MS);
}

const islandProjects = [
  { id: 'fp-1', name: '3D Zpyral', milestones: [] },
  { id: 'fp-2', name: 'alexgoodhart', milestones: [] },
  { id: 'fp-3', name: 'ComposerSite', milestones: [] },
  { id: 'fp-4', name: 'Sweep', importance: 5, size: 1, milestones: [] },
  { id: 'fp-5', name: 'Read a book', importance: 7, size: 2, relevance: 'rest and recharge', milestones: [] },
  { id: 'fp-6', name: 'Chromap', milestones: [] },
  { id: 'fp-7', name: 'Explorio', milestones: [] },
  { id: 'fp-8', name: 'I Want You Green', milestones: [] },
  { id: 'fp-9', name: 'Spruce', importance: 4, size: 1, milestones: [] },
  { id: 'fp-10', name: 'KYBDMIDI', milestones: [] },
  { id: 'fp-11', name: 'MidiFly', milestones: [] },
];

const organizerItems = [
  {
    id: 'ev-1', type: 'event', title: 'Lunch', status: 'pending',
    scheduled_start_at: new Date(`${todayStr}T12:30:00`).getTime(),
    scheduled_end_at: new Date(`${todayStr}T13:15:00`).getTime(),
    duration_seconds: 45 * 60, tags: [], revision: 1,
  },
];

const placements = [
  {
    id: 'pl-1', ref_id: 'task-1', occurrence_date: todayStr,
    start_minute: 10 * 60, duration_minutes: 60, session_completed: false,
    revision: 1, task: { title: 'Complete SHEIN Returns', status: 'pending' },
  },
];

const settingsStore = new Map([['selected_model', 'mock-model']]);

const PREP = [
  'remember this is for relaxation.',
  'be in comfortable clothes',
  'silent mode electronics',
  'use proper lighting',
  'have some water nearby',
];
const STEPS = [
  'clear the immediate area',
  'set a gentle timer',
  'start with the smallest piece',
  'check the result once',
];
const SUPPORT = [
  'starting is the whole battle — 2 minutes counts',
  'nobody grades this; done beats perfect',
  'you can stop at the break guilt-free',
];

let askedOnce = false;

function buildMockPlan(payload) {
  const win = payload.window || { startMinute: Math.min(nowMinute() + 15, 22 * 60 - 120), endMinute: 22 * 60 };
  const channels = payload.channels || {};
  const picks = [
    ...(payload.candidates || []).map((candidate) => ({
      kind: candidate.type, refId: candidate.id, title: candidate.name || candidate.title,
    })),
    ...(payload.custom_items || []).map((item) => ({ kind: 'custom', refId: null, title: item })),
  ];
  let cursor = Math.max(win.startMinute, Math.min(nowMinute() - 20, 1439));
  const activities = [];
  picks.forEach((pick, index) => {
    const duration = index === 0 ? 40 : 15;
    if (index === 3) {
      activities.push({ kind: 'break', refId: null, title: 'break', date: payload.date, startMinute: cursor, durationMinutes: 25 });
      cursor += 30;
    }
    const entry = {
      kind: pick.kind, refId: pick.refId, title: pick.title,
      date: payload.date, startMinute: cursor, durationMinutes: duration,
    };
    // Tag the first bullet with the activity title so the harness can
    // demonstrate that prep/steps belong to the selected activity.
    if (channels.preparation) entry.prep = PREP.map((line, lineIndex) => (lineIndex === 0 ? `${pick.title} — ${line}` : line));
    if (channels.steps) entry.steps = STEPS.map((line, lineIndex) => (lineIndex === 0 ? `${pick.title} — ${line}` : line));
    if (channels.support) entry.support = SUPPORT;
    activities.push(entry);
    cursor += duration + 5;
  });
  return {
    summary: `Mock priorifact: ${picks.length} picks packed into the ${payload.timeframe} window.`,
    activities,
  };
}

window.api = {
  platform: 'darwin',

  islandLoadState: async () => ({ projects: islandProjects }),

  langgraphCreateThread: async (kind) => ({ thread_id: `mock-${kind}-thread` }),

  langgraphSendMessage: async (threadId, message) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const lastBrace = message.lastIndexOf('\n{');
    const payload = JSON.parse(message.slice(lastBrace + 1));
    const isAnswerTurn = message.includes('The user answered your previous question with:');
    let reply;
    if (payload.ask_for_details && !askedOnce && !isAnswerTurn) {
      askedOnce = true;
      reply = { needsDetails: true, question: 'Mock check: any hard stop time I should plan around?' };
    } else {
      reply = buildMockPlan(payload);
    }
    return { messages: [{ role: 'assistant', content: JSON.stringify(reply) }] };
  },

  localData: {
    onChanged: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    settings: {
      get: async (key) => (settingsStore.has(key) ? { key, value: settingsStore.get(key) } : null),
      set: async (key, value) => {
        settingsStore.set(key, value);
        notify(['settings']);
        return { row: { key, value } };
      },
      list: async () => Object.fromEntries(settingsStore),
    },
    tasks: {
      list: async () => tasksRows.map((row) => ({ ...row })),
      get: async (id) => tasksRows.find((row) => row.id === id) || null,
      create: async (input) => {
        const row = {
          id: `task-${taskSeq += 1}`, title: input.title, description: input.description || '',
          status: input.status || 'pending', priority: input.priority || 'normal',
          focus_group_id: input.focusGroupId || null, focus_group_source: input.focusGroupId ? 'manual' : null,
          revision: 1, due_at: input.dueAt || null, subtasks: [], taskLog: [],
        };
        tasksRows.push(row);
        if (!row.focus_group_id) sortSoon(row);
        notify(['tasks']);
        return { row };
      },
      update: async (id, revision, patch) => {
        const row = tasksRows.find((entry) => entry.id === id);
        if (row) Object.assign(row, patch, { revision: (row.revision || 1) + 1 });
        notify(['tasks']);
        return { row };
      },
      setFocusGroup: async (id, focusGroupId) => {
        const row = tasksRows.find((entry) => entry.id === id);
        if (row) Object.assign(row, { focus_group_id: focusGroupId, focus_group_source: 'manual' });
        notify(['tasks']);
        return { row };
      },
      archive: async (id) => {
        const index = tasksRows.findIndex((entry) => entry.id === id);
        const [row] = index === -1 ? [] : tasksRows.splice(index, 1);
        notify(['tasks']);
        return { row };
      },
      steps: {
        create: async (parentId, input) => {
          const parent = tasksRows.find((entry) => entry.id === parentId);
          const row = {
            id: `st-${taskSeq += 1}`, parent_id: parentId, title: input.title,
            status: input.status || 'pending', priority: 'medium', revision: 1,
          };
          if (parent) parent.subtasks = [...(parent.subtasks || []), row];
          notify(['tasks']);
          return { row };
        },
        update: async (stepId, revision, patch) => {
          const row = tasksRows.flatMap((task) => task.subtasks || []).find((step) => step.id === stepId);
          if (row) Object.assign(row, patch);
          notify(['tasks']);
          return { row };
        },
        archive: async (stepId) => {
          tasksRows.forEach((task) => {
            task.subtasks = (task.subtasks || []).filter((step) => step.id !== stepId);
          });
          notify(['tasks']);
          return { row: null };
        },
      },
      focusGroups: {
        list: async () => focusGroups.map((group) => ({ ...group })),
        create: async (input) => {
          const row = {
            id: `fg-${groupSeq += 1}`, name: input.name, color: input.color,
            position: focusGroups.length, visible: true, is_fallback: false, revision: 1,
          };
          focusGroups.push(row);
          notify(['focusGroups']);
          return { row };
        },
        update: async (id, revision, patch) => {
          const row = focusGroups.find((group) => group.id === id);
          if (row) Object.assign(row, patch, { revision: row.revision + 1 });
          notify(['focusGroups']);
          return { row };
        },
        archive: async (id) => {
          const fallback = focusGroups.find((group) => group.is_fallback);
          const index = focusGroups.findIndex((group) => group.id === id && !group.is_fallback);
          if (index === -1) throw new Error('This group cannot be deleted');
          const [row] = focusGroups.splice(index, 1);
          const moved = tasksRows.filter((task) => task.focus_group_id === id);
          moved.forEach((task) => Object.assign(task, { focus_group_id: fallback.id, focus_group_source: 'fallback' }));
          notify(['focusGroups', 'tasks']);
          return { row, movedTasks: moved.length, fallbackGroupId: fallback.id };
        },
      },
    },
    placements: {
      list: async (filters = {}) => placements
        .filter((row) => !filters.id || row.id === filters.id)
        .filter((row) => !filters.dateFrom || (row.occurrence_date >= filters.dateFrom && row.occurrence_date <= filters.dateTo))
        .map((row) => ({ ...row })),
      create: async (input) => {
        const task = tasksRows.find((row) => row.id === input.refId);
        const row = {
          id: `pl-${placementSeq += 1}`,
          ref_id: input.refId,
          date: input.date,
          occurrence_date: input.date,
          start_minute: input.startMinute,
          duration_minutes: input.durationMinutes,
          session_completed: false,
          revision: 1,
          task: task ? { ...task } : null,
        };
        placements.push(row);
        notify(['placements']);
        return { row };
      },
      update: async (id, revision, patch) => {
        const row = placements.find((entry) => entry.id === id);
        if (row && patch.date !== undefined) {
          row.date = patch.date;
          row.occurrence_date = patch.date;
        }
        if (row && patch.startMinute !== undefined) row.start_minute = patch.startMinute;
        if (row && patch.durationMinutes !== undefined) row.duration_minutes = patch.durationMinutes;
        if (row) row.revision = revision + 1;
        notify(['placements']);
        return { row };
      },
    },
    organizer: {
      list: async () => organizerItems.map((row) => ({ ...row })),
      create: async (input) => {
        const row = {
          id: `ev-${eventSeq += 1}`,
          type: input.type,
          title: input.title,
          body: input.body || '',
          status: input.status || 'pending',
          scheduled_start_at: input.scheduledStartAt,
          scheduled_end_at: input.scheduledEndAt,
          duration_seconds: input.durationSeconds,
          tags: input.tags || [],
          revision: 1,
        };
        organizerItems.push(row);
        notify(['organizer']);
        return { row };
      },
      update: async (id, revision, patch) => {
        const row = organizerItems.find((entry) => entry.id === id);
        if (row && patch.title !== undefined) row.title = patch.title;
        if (row && patch.scheduledStartAt !== undefined) row.scheduled_start_at = patch.scheduledStartAt;
        if (row && patch.scheduledEndAt !== undefined) row.scheduled_end_at = patch.scheduledEndAt;
        if (row && patch.durationSeconds !== undefined) row.duration_seconds = patch.durationSeconds;
        if (row) row.revision = revision + 1;
        notify(['organizer']);
        return { row };
      },
      archive: async () => { throw new Error('not in mock'); },
    },
    stickyNotes: { archive: async () => { throw new Error('not in mock'); } },
    threads: {
      messages: {
        append: async (threadId, message) => {
          console.log('[mock thread]', threadId, message.role, String(message.content).slice(0, 120));
        },
      },
    },
  },
};

console.log('[briizify-preview] window.api mock installed —', todayStr);
