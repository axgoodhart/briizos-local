/** Places tasks that have no focus group yet, on the "Background helpers" model route. */
const { logger } = require('./logger');
const { askModel, parseJson, friendlyAiProblem, aiNextStep, modelLabel } = require('./background-ai');

// ==== TASK FOCUS SORTER ====
const START_DELAY_MS = 4000;      // let the app finish opening first
const DEBOUNCE_MS = 400;          // gather a burst of new tasks into one request
const BATCH_SIZE = 40;            // tasks per AI request
const MAX_BATCHES_PER_RUN = 25;
const TITLE_CHARS = 200;
const DESCRIPTION_CHARS = 300;
const LOGGED_TITLES = 12;

const clip = (text, max) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
};

function describeTask(task, index) {
  const parts = [`${index + 1}. ${clip(task.title, TITLE_CHARS)}`];
  const description = clip(task.description, DESCRIPTION_CHARS);
  if (description) parts.push(`   Notes: ${description}`);
  if (task.steps.length) parts.push(`   Steps: ${task.steps.map((step) => clip(step, 80)).join('; ')}`);
  return parts.join('\n');
}

// Returns Map(taskId → group) holding only the tasks the model placed in a real group.
async function askForGroups(tasks, groups, fallback) {
  const system = [
    'You sort a person\'s to-do tasks into the groups they named themselves.',
    'Return JSON only: {"assignments": [{"task": 1, "group": 2}]} with one entry per task, using the numbers shown.',
    'Read each group name literally and pick the group the task most plainly belongs to.',
    `When no group clearly fits a task, use the number of "${fallback.name}". Never invent a group.`,
  ].join('\n');
  const user = [
    `Groups:\n${groups.map((group, index) => `${index + 1}. ${group.name}`).join('\n')}`,
    `Tasks:\n${tasks.map(describeTask).join('\n')}`,
  ].join('\n\n');

  const parsed = parseJson(await askModel(system, user, 'Task focus groups'));
  const entries = Array.isArray(parsed) ? parsed : parsed?.assignments;
  if (!Array.isArray(entries)) throw new Error('The AI model answered, but not with the list of group choices that was asked for.');

  const picks = new Map();
  entries.forEach((entry) => {
    const task = tasks[Number(entry?.task) - 1];
    const group = groups[Number(entry?.group) - 1];
    if (task && group && !group.is_fallback) picks.set(task.id, group);
  });
  return picks;
}

function createTaskFocusSorter({ service }) {
  let timer = null;
  let running = false;
  let rerun = false;
  let stopped = false;

  async function sortBatch(tasks) {
    const groups = service.listTaskFocusGroups();
    const fallback = groups.find((group) => group.is_fallback);
    const started = Date.now();
    let picks = new Map();
    let problem = null;
    if (groups.length > 1) {
      try {
        picks = await askForGroups(tasks, groups, fallback);
      } catch (error) {
        problem = friendlyAiProblem(error);
      }
    }
    if (stopped) return; // the app is closing; these tasks are sorted on the next launch

    const { placed } = service.assignTaskFocusGroups(tasks.map((task) => {
      const group = picks.get(task.id);
      return { taskId: task.id, focusGroupId: (group || fallback).id, source: group ? 'ai' : 'fallback' };
    }));
    if (!placed.length) return;

    const nameOf = new Map(groups.map((group) => [group.id, group.name]));
    const titleOf = new Map(tasks.map((task) => [task.id, clip(task.title, 80)]));
    const lines = placed.map((entry) => `“${titleOf.get(entry.taskId)}” → ${nameOf.get(entry.focusGroupId) || fallback.name}`);
    const count = `${placed.length} task${placed.length === 1 ? '' : 's'}`;
    const evidence = {
      placements: lines.slice(0, LOGGED_TITLES),
      placementsNotListed: Math.max(0, lines.length - LOGGED_TITLES),
      groupsOffered: groups.map((group) => group.name),
      model: modelLabel(),
      durationMs: Date.now() - started,
    };

    if (problem) {
      logger.warn('tasks.focus', `${count} went into “${fallback.name}” because the AI model could not be asked which focus group fits. Nothing else about the tasks changed; each one can be dragged onto the right group in the Tasks panel.`, {
        ...evidence,
        problem,
        nextStep: aiNextStep(problem, 'No action is needed unless this keeps happening. Each new task gets its own attempt.'),
      });
      return;
    }
    const undecided = placed.filter((entry) => entry.source === 'fallback').length;
    logger.info('tasks.focus', groups.length > 1
      ? `${count} sorted into focus groups by the AI model${undecided ? `; ${undecided} had no clear match and went into “${fallback.name}”` : ''}. A task can be moved by dragging it onto another group, and a task moved by hand is never re-sorted.`
      : `${count} went into “${fallback.name}”, the only focus group, so no AI request was made.`, evidence);
  }

  async function run() {
    if (running) {
      rerun = true;
      return;
    }
    running = true;
    try {
      for (let batch = 0; batch < MAX_BATCHES_PER_RUN && !stopped; batch += 1) {
        const tasks = service.listUnsortedTasks(BATCH_SIZE);
        if (!tasks.length) break;
        await sortBatch(tasks);
      }
    } catch (error) {
      logger.error('tasks.focus', 'Sorting tasks into focus groups stopped before it finished. Tasks still waiting stay listed in the Tasks panel and are tried again after the next task change or the next time briizOS opens.', {
        problem: error?.message,
        errorCode: error?.code || null,
      });
    } finally {
      running = false;
      if (rerun) {
        rerun = false;
        schedule(DEBOUNCE_MS);
      }
    }
  }

  function schedule(delay) {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  }

  const onChanged = (change) => {
    if (change?.domains?.includes('tasks')) schedule(DEBOUNCE_MS);
  };

  return {
    start() {
      service.on('changed', onChanged);
      schedule(START_DELAY_MS);
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      service.off('changed', onChanged);
    },
  };
}

module.exports = { createTaskFocusSorter };
