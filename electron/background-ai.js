/** One-off requests on the "Background helpers" model route. */
const { SystemMessage, HumanMessage } = require('@langchain/core/messages');
const { createChatModel, getRoutingModel } = require('./agent/models');

const AI_TIMEOUT_MS = 45000;

function modelLabel() {
  return getRoutingModel('background') || 'the app default model';
}

function messageText(response) {
  const raw = response?.content;
  if (Array.isArray(raw)) return raw.map((p) => (typeof p === 'string' ? p : p?.text || '')).join(' ');
  return String(raw || '');
}

function parseJson(text) {
  const clean = String(text || '').replace(/```(?:json)?/gi, '').trim();
  const start = clean.search(/[[{]/);
  if (start === -1) return null;
  const open = clean[start];
  const end = clean.lastIndexOf(open === '{' ? '}' : ']');
  if (end <= start) return null;
  try {
    return JSON.parse(clean.slice(start, end + 1));
  } catch {
    return null;
  }
}

async function askModel(system, user, purpose) {
  const model = createChatModel({ name: getRoutingModel('background'), thinkingEnabled: false, purpose: `Background helpers · ${purpose}` });
  let timer = null;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The AI model did not answer within ${AI_TIMEOUT_MS / 1000} seconds (${purpose})`)), AI_TIMEOUT_MS);
  });
  try {
    const response = await Promise.race([model.invoke([new SystemMessage(system), new HumanMessage(user)]), deadline]);
    return messageText(response);
  } finally {
    clearTimeout(timer);
  }
}

function friendlyAiProblem(error) {
  const message = error?.message || 'Unknown problem';
  if (/Codex Subscription/i.test(message)) return 'Background helpers are routed to the Codex Subscription, which cannot answer these one-off requests. Pick an OpenAI, Claude or Gemini model for Background helpers in Settings → AI Routing.';
  if (/No encrypted API credential/i.test(message)) return 'The model chosen for Background helpers has no API key saved. Add one in Settings → Model, or route Background helpers to a model that has a key.';
  return message;
}

// A problem that already names its fix in Settings is its own next step.
function aiNextStep(problem, otherwise) {
  return /Settings/.test(problem) ? problem : otherwise;
}

module.exports = { askModel, parseJson, friendlyAiProblem, aiNextStep, modelLabel };
