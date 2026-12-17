// The picker and the request factory must agree, including on older cached profiles.
function usesResponses(profile) {
  return profile.provider === 'openai' && (profile.endpoints?.length
    ? profile.endpoints.includes('/v1/responses') : /^(gpt-[56]|o\d)/i.test(profile.model));
}

const LOCAL_GROUPS = {
  functions: 'Calendar, tasks, notes and other briizOS functions',
  custom: 'File, history, media and other workspace tools',
  patch: 'Apply a unified diff or replace an exact passage in a local file',
  shell: 'Request terminal commands under the current permission policy',
};

function chatOptions(profile) {
  const { provider, model = '' } = profile;
  const openai = provider === 'openai';
  const responses = usesResponses(profile);
  const gpt6 = openai && /^gpt-6/.test(model);
  const astra63 = gpt6 && /^gpt-6\.3-astra/.test(model);
  const modern = openai && /^gpt-[56]/.test(model) && !/chat-latest/.test(model);
  const codex = provider === 'codex';
  const claude = provider === 'claude';
  const gemini = provider === 'gemini';
  const tools = !codex && profile.supportsTools !== false;
  const hosted = tools && responses && /^(gpt-[56]|gpt-4(?:\.1|o)|o[34])/.test(model);
  const reasoning = profile.supportsThinking || modern;
  let effort = [];
  let mode = [];
  if (openai && reasoning) {
    effort = ['low', 'medium', 'high'];
    if (/^gpt-5\.[1-6]/.test(model) && !model.includes('-pro')) effort.unshift('none');
    if (/^gpt-5(-mini|-nano)?(-20\d\d-\d\d-\d\d)?$/.test(model)) effort.unshift('minimal');
    if (profile.supportsXhighEffort || astra63) effort.push('xhigh');
    if (profile.supportsMaxEffort || astra63) effort.push('max');
    if (/^o[13](-mini)?-pro/.test(model)) effort = ['high'];
    if (responses && modern) {
      mode = ['standard'];
      if (/^gpt-(5\.6|6(?:\.\d)?-(astra|sol|luna))/.test(model) && !astra63) mode.push('pro');
    }
  } else if (claude && reasoning) {
    mode = ['standard', 'off'];
  } else if (gemini && /^gemini-3/.test(model)) {
    effort = /flash/.test(model) ? ['low', 'medium', 'high'] : ['low', 'high'];
  } else if (codex) {
    effort = ['low', 'medium', 'high'];
  }

  const json = openai ? /^(gpt-[56]|gpt-4(?:\.1|o|-(?:turbo|1106|0125))|o[34])/.test(model)
    : gemini || provider === 'ollama';
  return {
    defaults: {
      serviceTier: 'default', format: 'text', mode: 'standard',
      effort: effort.includes('medium') ? 'medium' : effort.at(-1), verbosity: 'medium',
    },
    serviceTier: modern || (openai && /^gpt-4(?:\.1|o)/.test(model)) ? ['default', 'fast', 'auto'] : [],
    format: json ? ['text', 'json_object'] : ['text'],
    mode, effort,
    verbosity: modern ? ['low', 'medium', 'high'] : [],
    tools: {
      ...(tools ? LOCAL_GROUPS : {}),
      ...(hosted ? {
        mcp: 'Read-only tools from a public HTTPS MCP server',
        file: 'Search an existing OpenAI vector store',
        web: 'Search the web through OpenAI',
        code: 'Run calculations in a hosted container',
        ...(!/nano/.test(model) ? { image: 'Generate images through OpenAI' } : {}),
        ...(modern && !/nano/.test(model) ? { hostedShell: 'Run commands in an isolated OpenAI container' } : {}),
        ...(astra63 ? { video: 'Inspect a video already uploaded to OpenAI' } : {}),
        ...(gpt6 || /^gpt-5\.[456]/.test(model) ? { search: 'Load enabled local tools on demand' } : {}),
      } : {}),
    },
  };
}

function normalizeChatConfig(profile, source) {
  if (!source || typeof source !== 'object') return null;
  const options = chatOptions(profile);
  const config = { prompt: typeof source.prompt === 'string' ? source.prompt.trim() : '' };
  for (const key of ['serviceTier', 'format', 'mode', 'effort', 'verbosity']) {
    const value = options[key].includes(source[key]) ? source[key] : options.defaults[key];
    if (options[key].includes(value)) config[key] = value;
  }
  for (const key of Object.keys(options.tools)) {
    if (typeof source[key] === 'boolean') config[key] = source[key];
    else if (Object.hasOwn(LOCAL_GROUPS, key)) config[key] = true;
  }
  if (!options.tools.functions || (profile.provider === 'gemini' && config.format === 'json_object')) {
    for (const key of Object.keys(LOCAL_GROUPS)) config[key] = false;
  }
  if (!Object.keys(LOCAL_GROUPS).some(key => config[key])) delete config.search;
  if (config.mcp) {
    const url = new URL(source.serverUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('Use a public HTTPS MCP address without credentials or query parameters.');
    }
    config.serverUrl = url.href;
  }
  if (config.file) {
    if (!/^vs_[\w-]+$/.test(source.storeId)) throw new Error('File search needs a vector store ID starting with vs_.');
    config.storeId = source.storeId;
  }
  if (config.video) {
    if (!/^file-[\w-]+$/.test(source.videoId)) throw new Error('Video perception needs a hosted video ID starting with file-.');
    config.videoId = source.videoId;
  }
  return config;
}

// This is a filter on the graph's existing allowlist, never an execution grant.
function localToolEnabled(name, config) {
  if (name === 'bash') return config.shell !== false;
  if (name === 'str_replace') return config.patch !== false;
  if (name === 'task') return Object.keys(LOCAL_GROUPS).every(key => config[key] !== false);
  if (name.startsWith('briizos_') || ['ask_clarification', 'findScheduleConflicts'].includes(name)) return config.functions !== false;
  return config.custom !== false;
}

// Add native provider tools after LangChain has converted the graph's local functions.
// The SDK and the Portkey audit still receive the complete, identical request.
function configureResponses(request, config) {
  const tools = [...(request.tools || [])];
  if (config.search && tools.some(tool => tool.type === 'function')) {
    tools.forEach((tool, index) => {
      if (tool.type === 'function') tools[index] = { ...tool, defer_loading: true };
    });
    tools.push({ type: 'tool_search' });
  }
  if (config.mcp) tools.push({
    type: 'mcp', server_label: 'reference', server_url: config.serverUrl,
    allowed_tools: { read_only: true }, require_approval: 'never',
  });
  if (config.file) tools.push({ type: 'file_search', vector_store_ids: [config.storeId] });
  if (config.web) tools.push({ type: 'web_search' });
  if (config.image) tools.push({ type: 'image_generation' });
  if (config.code) tools.push({ type: 'code_interpreter', container: { type: 'auto' } });
  if (config.hostedShell) tools.push({ type: 'shell', environment: { type: 'container_auto' } });
  let input = request.input;
  if (config.video) {
    tools.push({ type: 'video_read', execution: 'server' });
    const index = input.findLastIndex(item => item.role === 'user');
    if (index < 0) throw new Error('Video perception needs a user message.');
    const message = input[index];
    const content = Array.isArray(message.content) ? message.content : [{ type: 'input_text', text: message.content }];
    input = input.slice();
    input[index] = { ...message, content: [{ type: 'input_video_reference', execution: 'server', file_id: config.videoId }, ...content] };
  }
  return { ...request, input, tools: tools.length ? tools : undefined };
}

module.exports = { chatOptions, normalizeChatConfig, usesResponses, localToolEnabled, configureResponses };
