// Connectors that no provider list can report. Every API model comes from electron/model-catalog.js.
const BUILT_IN_MODELS = Object.freeze([
  { name: 'codex-subscription', displayName: 'Codex Subscription', provider: 'codex', model: 'codex', maxTokens: null, supportsVision: true, supportsThinking: true },
]);

// Rows briizOS wrote itself; anything else in model_profiles was made by the user and is never retired automatically.
const CATALOG_PROFILE_PREFIXES = Object.freeze(['builtin:', 'catalog:']);

const ADAPTERS = Object.freeze({
  codex: 'openai_codex:AppServer',
  claude: 'langchain_anthropic:ChatAnthropic',
  openai: 'langchain_openai:ChatOpenAI',
  gemini: 'langchain_openai:ChatOpenAI', // Gemini is reached through the gateway in OpenAI shape
  ollama: 'langchain_openai:ChatOpenAI',
});
function adapterFor(provider) { return ADAPTERS[provider] || ADAPTERS.openai; }

module.exports = { BUILT_IN_MODELS, CATALOG_PROFILE_PREFIXES, ADAPTERS, adapterFor };
