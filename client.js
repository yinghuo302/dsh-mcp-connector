/**
 * Browser half of dsh-mcp-connector: the configuration panel in Settings.
 *
 * The panel renders into `settings.section` and talks to the Host half over
 * same-origin JSON routes (`/mcp-connector/api/...`). Edits save themselves
 * after a short pause; the Host validates the whole configuration and persists
 * it through the ConfigEditor, so saving here behaves like editing the profile
 * patch. Two pages: servers, and the per-tool permissions of every server.
 *
 * This file ships as-is (no build step): the module loader provides React and
 * this module registers one lazy slot factory.
 */

window.__ModuleLoader__.load({
  id: '@nilzx/dsh-mcp-connector',
  factory(require) {
    const React = require('react')
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const h = React.createElement

    const NS = 'mcpConnector'
    const STATE_URL = '/mcp-connector/api/state'
    const CONFIG_URL = '/mcp-connector/api/config'
    const ACTION_URL = '/mcp-connector/api/action'
    const SKILLS_URL = '/mcp-connector/api/skills'
    const SKILL_TOGGLE_URL = '/mcp-connector/api/skills/toggle'
    const AGENTS_DOCUMENTS_URL = '/mcp-connector/api/agents-documents'
    const POLICIES = ['allow', 'ask', 'deny', 'off']
    const SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/

    /* ------------------------------------------------------------------ */
    /* Dictionaries                                                        */
    /* ------------------------------------------------------------------ */

    const en = {
      title: 'MCP & Skills',
      tabMcp: 'MCP servers',
      tabSkills: 'Skills',
      tabAgents: 'AGENTS.md',
      agentsDsh: 'DSH instructions',
      agentsShared: 'Shared agent instructions',
      agentsSave: 'Save',
      agentsCreate: 'Create file',
      agentsDelete: 'Delete file',
      agentsDeleteUnavailable: 'This filesystem cannot safely identify the file for deletion.',
      agentsDeleting: 'Deleting…',
      agentsDeleteConfirm: 'Delete permanently? A symbolic link is removed without deleting its target.',
      agentsDeleteNow: 'Confirm deletion',
      agentsDeleteCancel: 'Cancel',
      agentsDeleteError: 'Could not delete the file',
      agentsReload: 'Reload files',
      agentsDiscard: 'Discard draft',
      agentsSaved: 'Saved',
      agentsNotCreated: 'Not created',
      agentsDirty: 'Unsaved changes',
      agentsLoading: 'Loading instructions…',
      agentsLoadError: 'Could not load instructions',
      agentsSaveError: 'Could not save; your draft is retained',
      agentsLimit: 'The text is too large to save.',
      skillTitle: 'Skills',
      skillSourceDsh: 'DSH user skills',
      skillSourceAgents: 'Agents user skills',
      skillEmpty: 'No skills found in the two user directories.',
      skillToggle: 'Allow model invocation',
      skillReadonly: 'Cannot safely edit this skill; edit its file manually.',
      skillRefresh: 'Refresh skills',
      skillLoading: 'Loading skills…',
      skillError: 'Could not update skills',
      subTabConfig: 'Connection',
      subTabTools: 'Permissions',
      subTabScope: 'Other',
      oauthOptions: 'OAuth options',
      addServer: 'Add server',
      add: 'Add',
      remove: 'Remove',
      removeConfirm: 'Remove this server?',
      reload: 'Reload',
      refresh: 'Refresh status',
      statusSaving: 'Saving…',
      statusSaved: 'Saved',
      statusDirty: 'Unsaved changes',
      statusInvalid: 'Incomplete configuration',
      statusError: 'Save failed',
      noEditor: 'This profile has no configuration editor. Edit the plugin configuration in cordis.patch.yml instead.',
      loadFailed: 'Could not load the configuration.',
      retry: 'Retry',
      enabled: 'Enabled',
      expand: 'Show settings',
      collapse: 'Hide settings',
      name: 'Server name',
      nameHint: 'Letters, digits, “_” and “-”; at most 32 characters. Used in tool names.',
      transport: 'Connection',
      transportStdio: 'Local process (stdio)',
      transportHttp: 'Remote endpoint (Streamable HTTP)',
      transportSse: 'Remote endpoint (legacy SSE)',
      command: 'Command',
      commandHint: 'Executable started for this server, for example npx.',
      url: 'Endpoint URL',
      urlHint: 'The MCP endpoint, for example https://mcp.example.com/mcp.',
      more: 'More connection settings',
      args: 'Arguments',
      argsHint: 'One argument per line.',
      cwd: 'Working directory',
      cwdHint: 'Optional. Empty means the Harness working directory.',
      env: 'Environment',
      envHint: 'Passed to the process. Use ${credential:NAME} for a stored secret.',
      headers: 'Headers',
      headersHint: 'Sent with every request. Use ${credential:NAME} for secrets.',
      auth: 'Sign-in',
      authNone: 'No sign-in',
      authBearer: 'Access token',
      authOauth: 'OAuth',
      token: 'Token',
      tokenHint: 'Sent as “Authorization: Bearer …”. Prefer ${credential:NAME}.',
      scopes: 'Scopes',
      scopesHint: 'Optional, space separated.',
      clientId: 'Client ID',
      clientIdHint: 'Optional. Leave empty to register automatically.',
      clientSecret: 'Client secret',
      clientSecretHint: 'Optional. Prefer ${credential:NAME}.',
      callbackPort: 'Callback port',
      callbackPortHint: 'Optional fixed local port for the OAuth callback.',
      resource: 'Resource',
      resourceHint: 'Optional OAuth resource indicator.',
      oauthBrowser: 'Open the sign-in page automatically',
      delegation: 'Temporary agents',
      delegationAllow: 'Allow access',
      delegationDeny: 'Block access',
      delegationHint: 'Block temporary agents from using this server, for example a personal memory server.',
      scope: 'Where it applies',
      scopeGlobal: 'Everywhere (global)',
      scopeWorkspaces: 'Only in selected workspaces',
      scopeHint: 'Global servers are available in every session. Workspace servers only appear in sessions that run in one of the selected directories.',
      scopePick: 'Workspaces',
      scopeNoWorkspaces: 'This profile has no workspaces yet; the server stays global.',
      advanced: 'Advanced options',
      timeout: 'Tool call timeout (ms)',
      startupTimeout: 'Connect timeout (ms)',
      reconnect: 'Reconnect automatically',
      reconnectAttempts: 'Attempts',
      status: 'Status',
      toolCount: '{count} tools',
      toolCountOne: '1 tool',
      noTools: 'No tools yet',
      authorize: 'Sign in',
      reauthorize: 'Sign in again',
      reconnectNow: 'Reconnect',
      logout: 'Forget sign-in',
      authUrl: 'Open the sign-in page',
      pending: 'Waiting for sign-in',
      lastError: 'Last error',
      globalOptions: 'Options',
      failOnStartup: 'Refuse to start when a server cannot connect',
      failOnStartupHint: 'Otherwise the Harness starts and the server keeps retrying in the background.',
      openBrowser: 'Open OAuth sign-in pages automatically',
      toolsDefault: 'Default for other tools',
      toolsInherit: 'Default',
      toolsOffline: 'Connect the server to list its tools. The default and pattern rules still apply.',
      toolsPatterns: 'Pattern rules',
      toolsPatternsHint: 'Matched in order against the tool name; “*” matches anything. Use them for tools the server has not listed yet.',
      rulePattern: 'Tool name or pattern',
      toolsSetTo: 'Set to',
      policyAllow: 'Allow',
      policyAsk: 'Ask',
      policyDeny: 'Block',
      policyOff: 'Hide',
      state_idle: 'Idle',
      state_connecting: 'Connecting',
      state_connected: 'Connected',
      state_authorizing: 'Needs sign-in',
      state_reconnecting: 'Reconnecting',
      state_failed: 'Failed',
      state_disconnected: 'Signed out',
      state_disabled: 'Disabled',
      state_disposed: 'Unloaded',
      state_none: 'Not saved yet',
      nameRequired: 'Every server needs a name.',
      nameInvalid: 'Server names use letters, digits, “_” and “-”, at most 32 characters.',
      nameDuplicate: 'Two servers cannot share a name.',
      commandRequired: 'A local process needs a command.',
      urlRequired: 'A remote endpoint needs a URL.',
      urlInvalid: 'The endpoint must start with http:// or https://.',
      portInvalid: 'The callback port must be a number between 0 and 65535.',
      scopeRequired: 'Pick at least one workspace, or switch the scope back to global.',
    }

    const zh = {
      title: 'MCP 与 Skills',
      tabMcp: 'MCP 服务器',
      tabSkills: 'Skills',
      tabAgents: 'AGENTS.md',
      agentsDsh: 'DSH 用户指令',
      agentsShared: '共享智能体指令',
      agentsSave: '保存',
      agentsCreate: '创建文件',
      agentsDelete: '删除文件',
      agentsDeleteUnavailable: '当前文件系统无法安全识别删除目标。',
      agentsDeleting: '删除中…',
      agentsDeleteConfirm: '确定永久删除？若为软链接，仅删除链接，不删除目标。',
      agentsDeleteNow: '确认删除',
      agentsDeleteCancel: '取消',
      agentsDeleteError: '删除失败',
      agentsReload: '重新加载文件',
      agentsDiscard: '放弃草稿',
      agentsSaved: '已保存',
      agentsNotCreated: '尚未创建',
      agentsDirty: '有未保存的修改',
      agentsLoading: '正在加载指令…',
      agentsLoadError: '无法加载指令',
      agentsSaveError: '保存失败；草稿已保留',
      agentsLimit: '文本过长，无法保存。',
      skillTitle: 'Skills',
      skillSourceDsh: 'DSH 用户技能',
      skillSourceAgents: 'Agents 用户技能',
      skillEmpty: '两个用户目录中均未发现技能。',
      skillToggle: '允许模型调用',
      skillReadonly: '无法安全修改此技能，请手动编辑文件。',
      skillRefresh: '刷新技能',
      skillLoading: '正在加载技能…',
      skillError: '无法更新技能',
      subTabConfig: '连接',
      subTabTools: '权限',
      subTabScope: '其他',
      oauthOptions: 'OAuth 选项',
      addServer: '添加服务器',
      add: '添加',
      remove: '删除',
      removeConfirm: '确定删除这个服务器吗？',
      reload: '重新加载',
      refresh: '刷新状态',
      statusSaving: '正在保存…',
      statusSaved: '已保存',
      statusDirty: '有未保存的修改',
      statusInvalid: '配置不完整',
      statusError: '保存失败',
      noEditor: '当前配置没有配置编辑器，请改为编辑 cordis.patch.yml。',
      loadFailed: '无法加载配置。',
      retry: '重试',
      enabled: '已启用',
      expand: '展开设置',
      collapse: '收起设置',
      name: '服务器名称',
      nameHint: '字母、数字、“_”和“-”，最多 32 个字符，会出现在工具名里。',
      transport: '连接方式',
      transportStdio: '本地进程（stdio）',
      transportHttp: '远程端点（Streamable HTTP）',
      transportSse: '远程端点（旧版 SSE）',
      command: '命令',
      commandHint: '启动服务器的可执行文件，例如 npx。',
      url: '端点地址',
      urlHint: 'MCP 端点，例如 https://mcp.example.com/mcp。',
      more: '更多连接设置',
      args: '参数',
      argsHint: '每行一个参数。',
      cwd: '工作目录',
      cwdHint: '可选，留空表示 Harness 的工作目录。',
      env: '环境变量',
      envHint: '传给子进程。可用 ${credential:名称} 读取已保存的密钥。',
      headers: '请求头',
      headersHint: '每次请求都会带上。密钥请用 ${credential:名称}。',
      auth: '登录方式',
      authNone: '不需要登录',
      authBearer: '访问令牌',
      authOauth: 'OAuth 登录',
      token: '令牌',
      tokenHint: '以“Authorization: Bearer …”发送。建议使用 ${credential:名称}。',
      scopes: '授权范围',
      scopesHint: '可选，用空格分隔。',
      clientId: '客户端 ID',
      clientIdHint: '可选，留空则自动注册。',
      clientSecret: '客户端密钥',
      clientSecretHint: '可选，建议使用 ${credential:名称}。',
      callbackPort: '回调端口',
      callbackPortHint: '可选，指定 OAuth 回调使用的本地端口。',
      resource: '资源标识',
      resourceHint: '可选，OAuth 的 resource 参数。',
      oauthBrowser: '自动打开登录页面',
      delegation: '临时子代理',
      delegationAllow: '允许访问',
      delegationDeny: '禁止访问',
      delegationHint: '禁止临时子代理使用此服务，例如个人记忆服务。',
      scope: '作用范围',
      scopeGlobal: '全局（所有会话）',
      scopeWorkspaces: '仅在指定工作区',
      scopeHint: '全局服务器在所有会话中可用；指定工作区后，只有在这些目录中运行的会话才会看到对应工具。',
      scopePick: '工作区',
      scopeNoWorkspaces: '当前配置还没有工作区，服务器将保持全局。',
      advanced: '高级选项',
      timeout: '工具调用超时（毫秒）',
      startupTimeout: '连接超时（毫秒）',
      reconnect: '自动重连',
      reconnectAttempts: '重试次数',
      status: '状态',
      toolCount: '{count} 个工具',
      toolCountOne: '1 个工具',
      noTools: '暂无工具',
      authorize: '登录',
      reauthorize: '重新登录',
      reconnectNow: '重连',
      logout: '忘记登录',
      authUrl: '打开登录页面',
      pending: '等待登录中',
      lastError: '最近一次错误',
      globalOptions: '选项',
      failOnStartup: '有服务器连不上时拒绝启动',
      failOnStartupHint: '关闭后 Harness 仍会启动，该服务器会在后台持续重试。',
      openBrowser: '自动打开 OAuth 登录页面',
      toolsDefault: '其余工具的默认权限',
      toolsInherit: '默认',
      toolsOffline: '连接该服务器后会列出工具；默认值和模式规则仍然有效。',
      toolsPatterns: '按模式匹配的规则',
      toolsPatternsHint: '按顺序与工具名匹配，“*”可匹配任意字符，适用于服务器尚未列出的工具。',
      rulePattern: '工具名或匹配模式',
      toolsSetTo: '设置为',
      policyAllow: '允许',
      policyAsk: '询问',
      policyDeny: '禁止',
      policyOff: '隐藏',
      state_idle: '空闲',
      state_connecting: '连接中',
      state_connected: '已连接',
      state_authorizing: '需要登录',
      state_reconnecting: '重连中',
      state_failed: '失败',
      state_disconnected: '已退出登录',
      state_disabled: '已停用',
      state_disposed: '已卸载',
      state_none: '尚未保存',
      nameRequired: '每个服务器都需要名称。',
      nameInvalid: '服务器名称只能用字母、数字、“_”和“-”，最多 32 个字符。',
      nameDuplicate: '两个服务器不能使用同一个名称。',
      commandRequired: '本地进程需要填写命令。',
      urlRequired: '远程端点需要填写地址。',
      urlInvalid: '端点地址必须以 http:// 或 https:// 开头。',
      portInvalid: '回调端口必须是 0 到 65535 之间的数字。',
      scopeRequired: '请至少选择一个工作区，或把作用范围改回全局。',
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    let uidCounter = 0
    const uid = () => `s${++uidCounter}`
    const clone = value => JSON.parse(JSON.stringify(value))
    const isObject = value => typeof value === 'object' && value !== null && !Array.isArray(value)
    const lines = text => text.split('\n').map(line => line.trim()).filter(line => line !== '')
    /** Canonical JSON: object key order never changes equality. */
    function canonical(value) {
      if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
      if (value !== null && typeof value === 'object') {
        return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`
      }
      return JSON.stringify(value)
    }
    const same = (a, b) => canonical(a) === canonical(b)

    function rowsToObject(rows) {
      const result = {}
      for (const row of rows) {
        const key = row.key.trim()
        if (key !== '') result[key] = row.value
      }
      return result
    }

    const objectToRows = value => Object.entries(isObject(value) ? value : {})
      .map(([key, entry]) => ({ key, value: String(entry) }))

    function numberText(text) {
      const trimmed = String(text).trim()
      if (trimmed === '') return undefined
      const value = Number(trimmed)
      return Number.isFinite(value) ? value : undefined
    }

    function serverDraft(name, value) {
      const source = isObject(value) ? value : {}
      const auth = isObject(source.auth) ? source.auth : {}
      const tools = isObject(source.tools) ? source.tools : {}
      const rules = isObject(tools.rules) ? tools.rules : {}
      const reconnect = isObject(source.reconnect) ? source.reconnect : {}
      const scope = isObject(source.scope) ? source.scope : {}
      return {
        key: uid(),
        name,
        originalName: name,
        original: clone(source),
        tab: 'config',
        expanded: false,
        more: false,
        advanced: false,
        enabled: source.enabled !== false,
        transport: source.transport === 'stdio' ? 'stdio' : source.transport === 'sse' ? 'sse' : 'streamable-http',
        command: typeof source.command === 'string' ? source.command : '',
        argsText: Array.isArray(source.args) ? source.args.join('\n') : '',
        cwd: typeof source.cwd === 'string' ? source.cwd : '',
        envRows: objectToRows(source.env),
        url: typeof source.url === 'string' ? source.url : '',
        headerRows: objectToRows(source.headers),
        authType: auth.type === 'bearer' || auth.type === 'oauth' ? auth.type : 'none',
        token: typeof auth.token === 'string' ? auth.token : '',
        scopes: Array.isArray(auth.scopes) ? auth.scopes.join(' ') : typeof auth.scopes === 'string' ? auth.scopes : '',
        clientId: typeof auth.clientId === 'string' ? auth.clientId : '',
        clientSecret: typeof auth.clientSecret === 'string' ? auth.clientSecret : '',
        callbackPort: auth.callbackPort === undefined ? '' : String(auth.callbackPort),
        resource: typeof auth.resource === 'string' ? auth.resource : '',
        oauthBrowser: auth.openBrowser !== false,
        toolsDefault: POLICIES.includes(tools.default) ? tools.default : 'allow',
        rules: Object.entries(rules).map(([pattern, policy]) => ({ key: uid(), pattern, policy })),
        delegation: source.delegation === 'deny' ? 'deny' : 'allow',
        scopeMode: scope.mode === 'workspaces' ? 'workspaces' : 'global',
        scopePaths: Array.isArray(scope.paths) ? [...scope.paths] : [],
        toolCallTimeout: source.toolCallTimeoutMs === undefined ? '' : String(source.toolCallTimeoutMs),
        startupTimeout: source.startupTimeoutMs === undefined ? '' : String(source.startupTimeoutMs),
        reconnectEnabled: reconnect.enabled !== false,
        reconnectAttempts: reconnect.maxAttempts === undefined ? '' : String(reconnect.maxAttempts),
      }
    }

    function draftFromConfig(config) {
      const servers = isObject(config?.servers) ? config.servers : {}
      return {
        ...(config?.recoveries === undefined ? {} : { recoveries: clone(config.recoveries) }),
        failOnStartupError: config?.failOnStartupError === true,
        openBrowser: config?.openBrowser !== false,
        servers: Object.entries(servers).map(([name, value]) => serverDraft(name, value)),
      }
    }

    function serverConfig(draft) {
      const value = clone(draft.original)
      value.enabled = draft.enabled
      value.transport = draft.transport
      if (draft.delegation === 'deny') value.delegation = 'deny'
      else delete value.delegation
      for (const key of ['command', 'args', 'env', 'cwd', 'url', 'headers', 'auth', 'scope']) delete value[key]

      if (draft.transport === 'stdio') {
        value.command = draft.command.trim()
        const args = lines(draft.argsText)
        if (args.length > 0) value.args = args
        const env = rowsToObject(draft.envRows)
        if (Object.keys(env).length > 0) value.env = env
        if (draft.cwd.trim() !== '') value.cwd = draft.cwd.trim()
      } else {
        value.url = draft.url.trim()
        const headers = rowsToObject(draft.headerRows)
        if (Object.keys(headers).length > 0) value.headers = headers
        if (draft.authType === 'bearer') {
          value.auth = { type: 'bearer', token: draft.token.trim() }
        } else if (draft.authType === 'oauth') {
          const auth = { type: 'oauth' }
          const scopes = lines(draft.scopes.replace(/,/g, '\n')).join(' ')
          if (scopes !== '') auth.scopes = scopes
          if (draft.clientId.trim() !== '') auth.clientId = draft.clientId.trim()
          if (draft.clientSecret.trim() !== '') auth.clientSecret = draft.clientSecret.trim()
          const port = numberText(draft.callbackPort)
          if (port !== undefined) auth.callbackPort = port
          if (draft.resource.trim() !== '') auth.resource = draft.resource.trim()
          if (!draft.oauthBrowser) auth.openBrowser = false
          value.auth = auth
        }
      }

      if (draft.scopeMode === 'workspaces' && draft.scopePaths.length > 0) {
        value.scope = { mode: 'workspaces', paths: [...draft.scopePaths] }
      }

      const tools = { default: draft.toolsDefault }
      const rules = {}
      for (const rule of draft.rules) {
        const pattern = rule.pattern.trim()
        if (pattern !== '') rules[pattern] = rule.policy
      }
      if (Object.keys(rules).length > 0) tools.rules = rules
      value.tools = tools

      const timeout = numberText(draft.toolCallTimeout)
      if (timeout !== undefined) value.toolCallTimeoutMs = timeout
      else delete value.toolCallTimeoutMs
      const startup = numberText(draft.startupTimeout)
      if (startup !== undefined) value.startupTimeoutMs = startup
      else delete value.startupTimeoutMs

      const reconnect = isObject(value.reconnect) ? { ...value.reconnect } : {}
      reconnect.enabled = draft.reconnectEnabled
      const attempts = numberText(draft.reconnectAttempts)
      if (attempts !== undefined) reconnect.maxAttempts = attempts
      else delete reconnect.maxAttempts
      if (Object.keys(reconnect).length > 0) value.reconnect = reconnect
      else delete value.reconnect

      return value
    }

    function configFromDraft(draft) {
      const servers = {}
      for (const server of draft.servers) servers[server.name.trim()] = serverConfig(server)
      const config = { servers }
      if (draft.recoveries !== undefined) config.recoveries = clone(draft.recoveries)
      if (draft.failOnStartupError) config.failOnStartupError = true
      if (!draft.openBrowser) config.openBrowser = false
      return config
    }

    function validateDraft(draft, t) {
      const seen = new Set()
      for (const server of draft.servers) {
        const name = server.name.trim()
        if (name === '') return t('nameRequired')
        if (!SERVER_NAME.test(name)) return t('nameInvalid')
        if (seen.has(name.toLowerCase())) return t('nameDuplicate')
        seen.add(name.toLowerCase())
        if (server.transport === 'stdio' && server.command.trim() === '') return t('commandRequired')
        if (server.transport !== 'stdio') {
          const url = server.url.trim()
          if (url === '') return t('urlRequired')
          if (!/^https?:\/\/\S+$/i.test(url)) return t('urlInvalid')
        }
        if (server.authType === 'oauth' && server.callbackPort.trim() !== '') {
          const port = numberText(server.callbackPort)
          if (port === undefined || port < 0 || port > 65535) return t('portInvalid')
        }
        if (server.scopeMode === 'workspaces' && server.scopePaths.length === 0) return t('scopeRequired')
      }
      return null
    }

    /* ------------------------------------------------------------------ */
    /* Host API                                                            */
    /* ------------------------------------------------------------------ */

    async function api(url, init) {
      const response = await fetch(url, { credentials: 'same-origin', cache: 'no-store', ...init })
      let body
      try {
        body = await response.json()
      } catch {
        body = undefined
      }
      if (!response.ok || body?.ok === false) {
        const error = new Error(body?.error ?? `HTTP ${response.status}`)
        error.status = response.status
        throw error
      }
      return body
    }

    async function loadState({ attempts = 5 } = {}) {
      let lastError
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
          return await api(STATE_URL)
        } catch (error) {
          lastError = error
          if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, 300 + attempt * 250))
        }
      }
      throw lastError
    }

    /* ------------------------------------------------------------------ */
    /* Controls                                                            */
    /* ------------------------------------------------------------------ */

    function Field({ id, label, hint, children }) {
      return h('div', { className: 'mcx-field' },
        label === undefined ? null : h('label', { className: 'mcx-label', htmlFor: id }, label),
        children,
        hint === undefined ? null : h('p', { className: 'mcx-hint' }, hint))
    }

    function TextInput({ id, value, onChange, placeholder, disabled, mono, inputMode }) {
      return h('input', {
        id,
        type: 'text',
        className: `mcx-input${mono ? ' mcx-mono' : ''}`,
        value,
        placeholder,
        disabled,
        inputMode,
        spellCheck: false,
        onChange: event => onChange(event.target.value),
        // Enter commits the field: it blurs, which is what triggers the save.
        onKeyDown: event => {
          if (event.key === 'Enter') event.currentTarget.blur()
        },
      })
    }

    function Select({ id, value, onChange, options, disabled, ariaLabel }) {
      return h('select', {
        id,
        className: 'mcx-input mcx-select',
        value,
        disabled,
        'aria-label': ariaLabel,
        onChange: event => onChange(event.target.value),
      }, options.map(option => h('option', { key: option.value, value: option.value }, option.label)))
    }

    function Check({ checked, onChange, label, disabled }) {
      return h('label', { className: 'mcx-check' },
        h('input', { type: 'checkbox', checked, disabled, onChange: event => onChange(event.target.checked) }),
        h('span', {}, label))
    }

    function RowsEditor({ rows, onChange, t, disabled, keyPlaceholder, valuePlaceholder }) {
      const update = (key, patch) => onChange(rows.map(row => (row.key === key ? { ...row, ...patch } : row)))
      return h('div', { className: 'mcx-rows' }, [
        ...rows.map(row => h('div', { className: 'mcx-row', key: row.key },
          h('input', {
            className: 'mcx-input mcx-mono mcx-row-key',
            value: row.key,
            placeholder: keyPlaceholder,
            disabled,
            spellCheck: false,
            onChange: event => update(row.key, { key: event.target.value }),
          }),
          h('input', {
            className: 'mcx-input mcx-mono mcx-row-value',
            value: row.value,
            placeholder: valuePlaceholder,
            disabled,
            spellCheck: false,
            onChange: event => update(row.key, { value: event.target.value }),
          }),
          h('button', {
            type: 'button',
            className: 'mcx-icon',
            title: t('remove'),
            'aria-label': t('remove'),
            disabled,
            'data-commit': true,
            onClick: () => onChange(rows.filter(candidate => candidate.key !== row.key)),
          }, '×'))),
        h('button', {
          type: 'button',
          className: 'mcx-link-button',
          disabled,
          onClick: () => onChange([...rows, { key: uid(), value: '' }]),
        }, `+ ${t('add')}`),
      ])
    }

    function StatePill({ state, t }) {
      const key = `state_${state ?? 'none'}`
      const label = t(key) === key ? String(state) : t(key)
      const tone = state === 'connected' ? 'ok'
        : state === 'authorizing' ? 'warn'
          : state === 'failed' ? 'bad'
            : state === 'reconnecting' || state === 'connecting' ? 'busy'
              : 'idle'
      return h('span', { className: `mcx-pill mcx-pill-${tone}` }, label)
    }

    function PolicySelect({ value, onChange, t, label, disabled }) {
      return h(Select, {
        value,
        ariaLabel: label,
        disabled,
        options: [
          { value: 'inherit', label: t('toolsInherit') },
          { value: 'allow', label: t('policyAllow') },
          { value: 'ask', label: t('policyAsk') },
          { value: 'deny', label: t('policyDeny') },
          { value: 'off', label: t('policyOff') },
        ],
        onChange,
      })
    }

    /* ------------------------------------------------------------------ */
    /* Server card                                                         */
    /* ------------------------------------------------------------------ */

    function ScopeFields({ server, update, t, disabled, workspaces, support }) {
      const options = [
        { value: 'global', label: t('scopeGlobal') },
        { value: 'workspaces', label: t('scopeWorkspaces') },
      ]
      const toggle = path => {
        const next = server.scopePaths.includes(path)
          ? server.scopePaths.filter(candidate => candidate !== path)
          : [...server.scopePaths, path]
        update({ scopePaths: next })
      }
      return h('div', { className: 'mcx-field' },
        h(Field, { id: `delegation-${server.key}`, label: t('delegation'), hint: t('delegationHint') },
          h(Select, { id: `delegation-${server.key}`, value: server.delegation, disabled,
            options: [{ value: 'allow', label: t('delegationAllow') }, { value: 'deny', label: t('delegationDeny') }],
            onChange: value => update({ delegation: value }),
          })),
        h(Field, { id: `scope-${server.key}`, label: t('scope'), hint: t('scopeHint') },
          h(Select, {
            id: `scope-${server.key}`,
            value: server.scopeMode,
            options: support ? options : [options[0]],
            disabled,
            onChange: value => update({ scopeMode: value }),
          })),
        server.scopeMode !== 'workspaces'
          ? null
          : support
            ? h('div', { className: 'mcx-choices', role: 'group', 'aria-label': t('scopePick') },
                workspaces.map(workspace => h(Check, {
                  key: workspace.path,
                  checked: server.scopePaths.includes(workspace.path),
                  disabled,
                  label: workspace.title,
                  onChange: () => toggle(workspace.path),
                })))
            : h('p', { className: 'mcx-hint' }, t('scopeNoWorkspaces')))
    }

    function AuthFields({ server, update, t, disabled, id }) {
      const oauth = server.authType === 'oauth'
      return h('div', { className: 'mcx-panel' },
        h(Field, { id: id('auth'), label: t('auth') },
          h(Select, {
            id: id('auth'),
            value: server.authType,
            options: [
              { value: 'none', label: t('authNone') },
              { value: 'bearer', label: t('authBearer') },
              { value: 'oauth', label: t('authOauth') },
            ],
            disabled,
            onChange: value => update({ authType: value }),
          })),
        server.authType === 'bearer'
          ? h(Field, { id: id('token'), label: t('token'), hint: t('tokenHint') },
              h(TextInput, {
                id: id('token'),
                value: server.token,
                mono: true,
                disabled,
                placeholder: '${credential:MCP_TOKEN}',
                onChange: value => update({ token: value }),
              }))
          : null,
        oauth
          ? h('details', { className: 'mcx-details' },
              h('summary', {}, t('oauthOptions')),
              h('div', { className: 'mcx-grid' },
                h(Field, { id: id('scopes'), label: t('scopes'), hint: t('scopesHint') },
                h(TextInput, { id: id('scopes'), value: server.scopes, mono: true, disabled, onChange: value => update({ scopes: value }) })),
              h(Field, { id: id('clientId'), label: t('clientId'), hint: t('clientIdHint') },
                h(TextInput, { id: id('clientId'), value: server.clientId, mono: true, disabled, onChange: value => update({ clientId: value }) })),
              h(Field, { id: id('clientSecret'), label: t('clientSecret'), hint: t('clientSecretHint') },
                h(TextInput, { id: id('clientSecret'), value: server.clientSecret, mono: true, disabled, onChange: value => update({ clientSecret: value }) })),
              h(Field, { id: id('callbackPort'), label: t('callbackPort'), hint: t('callbackPortHint') },
                h(TextInput, { id: id('callbackPort'), value: server.callbackPort, inputMode: 'numeric', disabled, onChange: value => update({ callbackPort: value }) })),
              h(Field, { id: id('resource'), label: t('resource'), hint: t('resourceHint') },
                h(TextInput, { id: id('resource'), value: server.resource, mono: true, disabled, onChange: value => update({ resource: value }) })),
              h('div', { className: 'mcx-field' },
                h(Check, { checked: server.oauthBrowser, disabled, label: t('oauthBrowser'), onChange: value => update({ oauthBrowser: value }) }))))
          : null)
    }

    function MoreFields({ server, update, t, disabled, id }) {
      if (!server.more) return null
      if (server.transport === 'stdio') {
        return h('div', { className: 'mcx-panel' },
          h('div', { className: 'mcx-grid' },
            h(Field, { id: id('cwd'), label: t('cwd'), hint: t('cwdHint') },
              h(TextInput, { id: id('cwd'), value: server.cwd, mono: true, disabled, onChange: value => update({ cwd: value }) })),
            h(Field, { id: id('args'), label: t('args'), hint: t('argsHint') },
              h('textarea', {
                id: id('args'),
                className: 'mcx-input mcx-mono mcx-textarea',
                value: server.argsText,
                disabled,
                rows: 3,
                spellCheck: false,
                placeholder: '-y\n@modelcontextprotocol/server-github',
                onChange: event => update({ argsText: event.target.value }),
              })),
            h(Field, { id: id('env'), label: t('env'), hint: t('envHint') },
              h(RowsEditor, {
                rows: server.envRows,
                t,
                disabled,
                keyPlaceholder: 'NAME',
                valuePlaceholder: '${credential:NAME}',
                onChange: rows => update({ envRows: rows }),
              }))))
      }
      return h('div', { className: 'mcx-panel' },
        h('div', { className: 'mcx-grid' },
          h(Field, { id: id('headers'), label: t('headers'), hint: t('headersHint') },
            h(RowsEditor, {
              rows: server.headerRows,
              t,
              disabled,
              keyPlaceholder: 'X-Header',
              valuePlaceholder: 'value',
              onChange: rows => update({ headerRows: rows }),
            }))))
    }

    function AdvancedFields({ server, update, t, disabled, id }) {
      if (!server.advanced) return null
      return h('div', { className: 'mcx-grid mcx-grid-3' },
        h(Field, { id: id('toolTimeout'), label: t('timeout') },
          h(TextInput, { id: id('toolTimeout'), value: server.toolCallTimeout, inputMode: 'numeric', disabled, placeholder: '60000', onChange: value => update({ toolCallTimeout: value }) })),
        h(Field, { id: id('startupTimeout'), label: t('startupTimeout') },
          h(TextInput, { id: id('startupTimeout'), value: server.startupTimeout, inputMode: 'numeric', disabled, placeholder: '30000', onChange: value => update({ startupTimeout: value }) })),
        h('div', { className: 'mcx-field' },
          h(Check, { checked: server.reconnectEnabled, disabled, label: t('reconnect'), onChange: value => update({ reconnectEnabled: value }) }),
          h(Field, { id: id('attempts'), label: t('reconnectAttempts') },
            h(TextInput, { id: id('attempts'), value: server.reconnectAttempts, inputMode: 'numeric', disabled, placeholder: '10', onChange: value => update({ reconnectAttempts: value }) }))))
    }

    function RuntimePanel({ server, runtime, t, editable, act, busy }) {
      if (runtime === undefined) return null
      const oauth = server.authType === 'oauth'
      return h('div', { className: 'mcx-runtime' },
        h('div', { className: 'mcx-runtime-head' },
          h('span', { className: 'mcx-runtime-label' }, t('status')),
          h(StatePill, { state: runtime.state, t }),
          runtime.serverVersion === undefined ? null : h('span', { className: 'mcx-meta-text' }, runtime.serverVersion)),
        runtime.lastError === undefined ? null : h('p', { className: 'mcx-error-text' }, `${t('lastError')}: ${runtime.lastError}`),
        runtime.authorizationUrl === undefined ? null : h('p', { className: 'mcx-runtime-row' },
          h('a', { className: 'mcx-link', href: runtime.authorizationUrl, target: '_blank', rel: 'noopener noreferrer' }, t('authUrl'))),
        h('div', { className: 'mcx-runtime-actions' },
          oauth
            ? h('button', {
                type: 'button',
                className: 'mcx-button',
                disabled: !editable || busy,
                onClick: () => act('authorize', server.originalName),
              }, runtime.state === 'authorizing' ? t('reauthorize') : t('authorize'))
            : null,
          h('button', {
            type: 'button',
            className: 'mcx-button',
            disabled: !editable || busy,
            onClick: () => act('reconnect', server.originalName),
          }, t('reconnectNow')),
          oauth
            ? h('button', {
                type: 'button',
                className: 'mcx-button mcx-danger',
                disabled: !editable || busy,
                onClick: () => act('logout', server.originalName),
              }, t('logout'))
            : null))
    }

    /** Per-server tool permissions. */
    function ServerTools({ server, runtime, updateServer, t, disabled }) {
      const tools = runtime?.tools ?? []
      const setTool = (toolName, policy) => {
        updateServer(current => {
          const rules = current.rules.filter(rule => rule.pattern.trim() !== toolName)
          if (policy !== 'inherit') rules.push({ key: uid(), pattern: toolName, policy })
          return { rules }
        })
      }
      const policyOf = (toolName) => {
        const rule = server.rules.find(candidate => candidate.pattern.trim() === toolName)
        return rule === undefined ? 'inherit' : rule.policy
      }
      return h('div', { className: 'mcx-tools' },
        h('div', { className: 'mcx-tools-head' },
          h('span', { className: 'mcx-label' }, t('toolsDefault')),
          h(Select, {
            value: server.toolsDefault,
            ariaLabel: t('toolsDefault'),
            disabled,
            options: [
              { value: 'allow', label: t('policyAllow') },
              { value: 'ask', label: t('policyAsk') },
              { value: 'deny', label: t('policyDeny') },
              { value: 'off', label: t('policyOff') },
            ],
            onChange: value => updateServer({ toolsDefault: value }),
          })),
        tools.length === 0
          ? h('p', { className: 'mcx-hint' }, t('toolsOffline'))
          : h('div', { className: 'mcx-tool-list' },
              tools.map(tool => h('div', { className: 'mcx-tool-row', key: tool.name },
                h('span', { className: 'mcx-tool-name mcx-mono' }, tool.remoteName ?? tool.name),
                h('span', { className: 'mcx-tool-resolved' }, tool.policy),
                h(PolicySelect, {
                  value: policyOf(tool.remoteName ?? tool.name),
                  t,
                  disabled,
                  label: tool.remoteName ?? tool.name,
                  onChange: value => setTool(tool.remoteName ?? tool.name, value),
                })))),
        h('details', { className: 'mcx-details' },
          h('summary', {}, t('toolsPatterns')),
          h('p', { className: 'mcx-hint' }, t('toolsPatternsHint')),
          h('div', { className: 'mcx-rules' },
            server.rules.map(rule => h('div', { className: 'mcx-rule', key: rule.key },
              h('input', {
                className: 'mcx-input mcx-mono',
                value: rule.pattern,
                placeholder: 'delete_*',
                disabled,
                spellCheck: false,
                'aria-label': t('rulePattern'),
                onChange: event => updateServer(current => ({
                  rules: current.rules.map(candidate => (candidate.key === rule.key ? { ...candidate, pattern: event.target.value } : candidate)),
                })),
              }),
              h('select', {
                className: 'mcx-input mcx-select',
                value: rule.policy,
                disabled,
                'aria-label': t('toolsSetTo'),
                onChange: event => updateServer(current => ({
                  rules: current.rules.map(candidate => (candidate.key === rule.key ? { ...candidate, policy: event.target.value } : candidate)),
                })),
              }, [
                { value: 'allow', label: t('policyAllow') },
                { value: 'ask', label: t('policyAsk') },
                { value: 'deny', label: t('policyDeny') },
                { value: 'off', label: t('policyOff') },
              ].map(option => h('option', { key: option.value, value: option.value }, option.label))),
              h('button', {
                type: 'button',
                className: 'mcx-icon',
                title: t('remove'),
                'aria-label': t('remove'),
                disabled,
                'data-commit': true,
                onClick: () => updateServer(current => ({ rules: current.rules.filter(candidate => candidate.key !== rule.key) })),
              }, '×'))),
            h('button', {
              type: 'button',
              className: 'mcx-link-button',
              disabled,
              onClick: () => updateServer(current => ({ rules: [...current.rules, { key: uid(), pattern: '', policy: 'allow' }] })),
            }, `+ ${t('add')}`))))
    }

    /** Connection configuration, only shown inside its own sub-tab. */
    function ServerConfig({ server, update, updateUi, t, disabled, id }) {
      const stdio = server.transport === 'stdio'
      return h('div', { className: 'mcx-stack' },
        h('div', { className: 'mcx-grid' },
          h(Field, { id: id('name'), label: t('name'), hint: t('nameHint') },
            h(TextInput, { id: id('name'), value: server.name, mono: true, disabled, onChange: value => update({ name: value }) })),
          h(Field, { id: id('transport'), label: t('transport') },
            h(Select, {
              id: id('transport'),
              value: server.transport,
              options: [
                { value: 'streamable-http', label: t('transportHttp') },
                { value: 'stdio', label: t('transportStdio') },
                { value: 'sse', label: t('transportSse') },
              ],
              disabled,
              onChange: value => update({ transport: value }),
            }))),
        stdio
          ? h(Field, { id: id('command'), label: t('command'), hint: t('commandHint') },
              h(TextInput, { id: id('command'), value: server.command, mono: true, disabled, placeholder: 'npx', onChange: value => update({ command: value }) }))
          : h(Field, { id: id('url'), label: t('url'), hint: t('urlHint') },
              h(TextInput, { id: id('url'), value: server.url, mono: true, disabled, placeholder: 'https://mcp.example.com/mcp', onChange: value => update({ url: value }) })),
        stdio ? null : h(AuthFields, { server, update, t, disabled, id }),
        h('button', {
          type: 'button',
          className: 'mcx-link-button',
          'aria-expanded': server.more,
          onClick: () => updateUi({ more: !server.more }),
        }, `${server.more ? '▾' : '▸'} ${t('more')}`),
        h(MoreFields, { server, update, t, disabled, id }),
        h('button', {
          type: 'button',
          className: 'mcx-link-button',
          'aria-expanded': server.advanced,
          onClick: () => updateUi({ advanced: !server.advanced }),
        }, `${server.advanced ? '▾' : '▸'} ${t('advanced')}`),
        h(AdvancedFields, { server, update, t, disabled, id }))
    }

    /** One server card: tools, scope, and configuration behind three sub-tabs. */
    function ServerCard({ server, runtime, update, updateUi, remove, t, editable, act, busy, dupe, workspaces, workspaceSupport }) {
      const tab = server.tab ?? 'config'
      const id = suffix => `mcx-${server.key}-${suffix}`
      const disabled = !editable
      const stdio = server.transport === 'stdio'
      const toolCount = runtime?.toolCount ?? 0
      const tabs = [
        { id: 'config', label: t('subTabConfig') },
        { id: 'tools', label: t('subTabTools') },
        { id: 'scope', label: t('subTabScope') },
      ]
      return h('section', { className: `mcx-card${server.enabled ? '' : ' mcx-card-off'}` },
        h('header', { className: 'mcx-card-head' },
          h('button', {
            type: 'button',
            className: 'mcx-disclosure',
            'aria-expanded': server.expanded,
            title: server.expanded ? t('collapse') : t('expand'),
            onClick: () => updateUi({ expanded: !server.expanded }),
          }, server.expanded ? '▾' : '▸'),
          h('div', { className: 'mcx-card-title' },
            h('span', { className: 'mcx-name' }, server.name.trim() === '' ? t('name') : server.name),
            h('span', { className: 'mcx-meta' },
              h('span', { className: 'mcx-pill mcx-pill-idle' }, stdio ? 'stdio' : server.transport === 'sse' ? 'sse' : 'http'),
              h(StatePill, { state: runtime?.state ?? 'none', t }),
              h('span', { className: 'mcx-meta-text' },
                toolCount === 0 ? t('noTools') : toolCount === 1 ? t('toolCountOne') : t('toolCount', { count: toolCount })))),
          h('div', { className: 'mcx-card-actions' },
            dupe ? h('span', { className: 'mcx-inline-error' }, t('nameDuplicate')) : null,
            h(Check, { checked: server.enabled, disabled, label: t('enabled'), onChange: value => update({ enabled: value }) }),
            h('button', {
              type: 'button',
              className: 'mcx-button mcx-danger',
              disabled,
              'data-commit': true,
              onClick: remove,
            }, t('remove')))),
        server.expanded
          ? h('div', { className: 'mcx-card-body' },
              h('div', { className: 'mcx-subtabs', role: 'tablist' },
                tabs.map(item => h('button', {
                  key: item.id,
                  type: 'button',
                  role: 'tab',
                  'aria-selected': tab === item.id,
                  className: `mcx-subtab${tab === item.id ? ' mcx-subtab-active' : ''}`,
                  onClick: () => updateUi({ tab: item.id }),
                }, item.label))),
              tab === 'config'
                ? h(ServerConfig, { server, update, updateUi, t, disabled, id })
                : tab === 'tools'
                  ? h(ServerTools, { server, runtime, updateServer: update, t, disabled })
                  : h('div', { className: 'mcx-panel' },
                      h(ScopeFields, { server, update, t, disabled, workspaces, support: workspaceSupport })),
              h(RuntimePanel, { server, runtime, t, editable, act, busy }))
          : null)
    }

    /* ------------------------------------------------------------------ */
    /* Panel                                                               */
    /* ------------------------------------------------------------------ */

    const CSS = `
.mcx { display: flex; flex-direction: column; gap: 16px; padding-bottom: 24px; max-width: 860px; }
.mcx--wide { width: 100%; max-width: none; min-width: 0; gap: 12px; }
.mcx-page-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.mcx-primary-tabs { margin-bottom: 18px; }
.mcx-file-tabs { display: flex; flex-wrap: wrap; gap: 6px; }
.mcx-file-tab { border: 1px solid transparent; border-radius: var(--dsw-radius-md); padding: 7px 12px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; cursor: pointer; }
.mcx-file-tab:hover { color: var(--dsw-alias-label-primary); }
.mcx-file-tab-active { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-primary); font-weight: 600; }
.mcx-file-tab-dirty::after { content: ' •'; color: var(--dsw-alias-state-warn-primary); }
.mcx-doc { min-width: 0; overflow: hidden; border: 1px solid var(--dsw-alias-border-l2); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1); }
.mcx-doc-head, .mcx-doc-footer { display: flex; align-items: center; gap: 10px; padding: 9px 12px; }
.mcx-doc-head { justify-content: space-between; border-bottom: 1px solid var(--dsw-alias-border-l1); }
.mcx-doc-footer { flex-wrap: wrap; border-top: 1px solid var(--dsw-alias-border-l1); }
.mcx-doc-path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.mcx-doc-spacer { flex: 1; }
.mcx-doc-error { padding: 0 12px 10px; }
.mcx-skill-card { background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-border-l2); }
@media (max-width: 560px) { .mcx-doc-head { align-items: flex-start; flex-direction: column; } }
.mcx-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.mcx-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 22px; color: var(--dsw-alias-label-primary); }
.mcx-subtitle { margin: 4px 0 0; font-size: 13px; line-height: 1.5; color: var(--dsw-alias-label-secondary); max-width: 62ch; }
.mcx-head-actions { display: flex; align-items: center; gap: 8px; flex: none; }
.mcx-subtabs { display: flex; gap: 4px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); margin-bottom: 2px; }
.mcx-subtab { padding: 6px 10px; border: none; border-bottom: 2px solid transparent; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; }
.mcx-subtab:hover { color: var(--dsw-alias-label-primary); }
.mcx-subtab-active { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 500; }
.mcx-stack { display: flex; flex-direction: column; gap: 12px; }
.mcx-button { height: 30px; padding: 0 12px; border-radius: var(--dsw-radius-md); border: 0.5px solid var(--dsw-alias-border-l4); background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.mcx-button:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.mcx-button:disabled { color: var(--dsw-alias-label-tertiary); cursor: default; }
.mcx-danger { color: var(--dsw-alias-state-error-primary); border-color: transparent; }
.mcx-danger:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover-danger); }
.mcx-icon { width: 28px; height: 28px; flex: none; border: none; border-radius: var(--dsw-radius-md); background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 16px; line-height: 1; cursor: pointer; }
.mcx-icon:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.mcx-link-button { align-self: flex-start; padding: 0; border: none; background: transparent; color: var(--dsw-alias-link); font: inherit; font-size: 13px; cursor: pointer; }
.mcx-link-button:hover { text-decoration: underline; }
.mcx-card { border: 0.5px solid var(--dsw-alias-settings-card-stroke); background: var(--dsw-alias-settings-card-fill); border-radius: var(--dsw-radius-md); overflow: hidden; }
.mcx-card-off { opacity: .72; }
.mcx-card-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
.mcx-disclosure { width: 24px; height: 24px; flex: none; border: none; background: transparent; color: var(--dsw-alias-label-tertiary); font-size: 12px; cursor: pointer; border-radius: var(--dsw-radius-md); }
.mcx-disclosure:hover { background: var(--dsw-alias-interactive-bg-hover); }
.mcx-card-title { display: flex; align-items: baseline; gap: 8px; min-width: 0; flex: 1; }
.mcx-name { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mcx-meta { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mcx-meta-text { font-size: 12px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.mcx-card-actions { display: flex; align-items: center; gap: 10px; flex: none; }
.mcx-card-body { display: flex; flex-direction: column; gap: 14px; padding: 4px 16px 16px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.mcx-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px 16px; align-items: start; }
.mcx-grid-3 { grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); }
.mcx-field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.mcx-label { font-size: 12px; font-weight: 500; line-height: 1.4; color: var(--dsw-alias-label-secondary); }
.mcx-hint { margin: 0; font-size: 12px; line-height: 1.45; color: var(--dsw-alias-label-tertiary); }
.mcx-input { width: 100%; box-sizing: border-box; height: 32px; padding: 0 10px; border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-3); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; }
.mcx-input:focus-visible { outline: none; border-color: var(--dsw-alias-state-business-primary); }
.mcx-input:disabled { color: var(--dsw-alias-label-tertiary); }
.mcx-select { appearance: none; padding-right: 26px; background-image: linear-gradient(45deg, transparent 50%, var(--dsw-alias-label-tertiary) 50%), linear-gradient(135deg, var(--dsw-alias-label-tertiary) 50%, transparent 50%); background-position: calc(100% - 14px) 14px, calc(100% - 9px) 14px; background-size: 5px 5px, 5px 5px; background-repeat: no-repeat; }
.mcx-textarea { height: auto; padding: 7px 10px; resize: vertical; line-height: 1.5; }
.mcx-agents-editor { display: block; height: clamp(320px, 52vh, 680px); min-height: 280px; padding: 14px; border: 0; border-radius: 0; background: var(--dsw-alias-bg-layer-1); line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; }
.mcx-agents-editor:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -2px; }
.mcx-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; }
.mcx-check { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--dsw-alias-label-primary); cursor: pointer; white-space: nowrap; }
.mcx-check input { width: 14px; height: 14px; accent-color: var(--dsw-alias-brand-primary); }
.mcx-choices { display: flex; flex-wrap: wrap; gap: 8px 16px; padding: 8px 0 2px; }
.mcx-panel { display: flex; flex-direction: column; gap: 12px; padding: 12px 14px; border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-module-platform); }
.mcx-rows { display: flex; flex-direction: column; gap: 6px; }
.mcx-row { display: flex; align-items: center; gap: 6px; }
.mcx-row-key { flex: 0 1 42%; }
.mcx-row-value { flex: 1 1 auto; }
.mcx-rules { display: flex; flex-direction: column; gap: 8px; }
.mcx-rule { display: flex; align-items: center; gap: 8px; }
.mcx-rule .mcx-input:first-child { flex: 1 1 auto; }
.mcx-pill { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px; font-size: 11px; line-height: 1; white-space: nowrap; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); }
.mcx-pill-ok { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); }
.mcx-pill-bad { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); }
.mcx-pill-warn { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }
.mcx-pill-busy { color: var(--dsw-alias-state-business-primary); background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent); }
.mcx-pill-idle { color: var(--dsw-alias-label-tertiary); }
.mcx-inline-error { font-size: 12px; color: var(--dsw-alias-state-error-primary); }
.mcx-runtime { display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.mcx-runtime-head { display: flex; align-items: center; gap: 8px; }
.mcx-runtime-label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-secondary); }
.mcx-runtime-row { margin: 0; font-size: 13px; }
.mcx-runtime-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.mcx-error-text { margin: 0; font-size: 12px; line-height: 1.45; color: var(--dsw-alias-state-error-primary); word-break: break-word; }
.mcx-notice { padding: 8px 12px; border-radius: var(--dsw-radius-md); font-size: 13px; line-height: 1.45; }
.mcx-notice-ok { color: var(--dsw-alias-state-success-primary); background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 10%, transparent); }
.mcx-notice-bad { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }
.mcx-notice-warn { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 10%, transparent); }
.mcx-options { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 0.5px solid var(--dsw-alias-settings-card-stroke); border-radius: var(--dsw-radius-md); }
.mcx-options-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.mcx-footer { display: flex; align-items: center; gap: 10px; }
.mcx-save-state { font-size: 12px; color: var(--dsw-alias-label-tertiary); }
.mcx-save-saving { color: var(--dsw-alias-state-business-primary); }
.mcx-save-error { color: var(--dsw-alias-state-error-primary); }
.mcx-save-dirty { color: var(--dsw-alias-state-warn-primary); }
.mcx-link { color: var(--dsw-alias-link); text-decoration: none; }
.mcx-link:hover { text-decoration: underline; }
.mcx-tools { display: flex; flex-direction: column; gap: 12px; }
.mcx-tools-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.mcx-tool-list { display: flex; flex-direction: column; gap: 6px; }
.mcx-tool-row { display: flex; align-items: center; gap: 10px; }
.mcx-tool-name { flex: 1 1 auto; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mcx-tool-resolved { font-size: 11px; color: var(--dsw-alias-label-tertiary); }
.mcx-tool-row .mcx-select { width: 120px; flex: none; }
.mcx-details { display: flex; flex-direction: column; gap: 10px; font-size: 13px; color: var(--dsw-alias-label-secondary); }
.mcx-details summary { cursor: pointer; font-size: 12px; color: var(--dsw-alias-label-secondary); }
`

    function Panel(props) {
      const t = props.t

      const [snapshot, setSnapshot] = useState({ loading: true, error: null, editable: true, reason: undefined, servers: [], workspaces: [], workspaceSupport: false })
      const [draft, setDraft] = useState(null)
      const [dirty, setDirty] = useState(false)
      const [saving, setSaving] = useState(false)
      const [busy, setBusy] = useState(false)
      const [notice, setNotice] = useState(null)
      const appliedConfigRef = useRef(undefined)
      const dirtyRef = useRef(false)
      const draftRef = useRef(null)
      const savingRef = useRef(false)
      const pendingSaveRef = useRef(false)
      const saveRef = useRef(undefined)
      dirtyRef.current = dirty
      draftRef.current = draft

      const applyState = useCallback((state, { force }) => {
        setSnapshot({
          loading: false,
          error: null,
          editable: state.editable,
          reason: state.reason,
          servers: state.servers ?? [],
          workspaces: state.workspaces ?? [],
          workspaceSupport: state.workspaceSupport === true,
        })
        // A status refresh carries the same configuration; rebuilding the draft
        // would remount every card and drop the sub-tab the user is on.
        const configKey = canonical(state.config)
        const configChanged = configKey !== appliedConfigRef.current
        if (!force && (dirtyRef.current || !configChanged)) return
        appliedConfigRef.current = configKey
        const next = draftFromConfig(state.config)
        const previous = draftRef.current
        if (previous !== null) {
          for (const server of next.servers) {
            const before = previous.servers.find(candidate => candidate.originalName === server.originalName)
            if (before !== undefined) {
              server.tab = before.tab
              server.expanded = before.expanded
              server.more = before.more
              server.advanced = before.advanced
            }
          }
        }
        setDraft(next)
        setDirty(false)
      }, [])

      const load = useCallback(async ({ force = false, attempts = 5 } = {}) => {
        try {
          const state = await loadState({ attempts })
          applyState(state, { force })
          return state
        } catch (error) {
          setSnapshot(current => ({ ...current, loading: false, error: error instanceof Error ? error.message : String(error) }))
          return undefined
        }
      }, [applyState])

      useEffect(() => { void load({ attempts: 2 }) }, [load])

      useEffect(() => {
        const timer = setInterval(() => {
          // Never replace a draft being edited or written.
          if (dirtyRef.current || savingRef.current) return
          void load({ attempts: 1 })
        }, 8000)
        return () => clearInterval(timer)
      }, [load])

      const updateServer = useCallback((key, patch) => {
        const current = draftRef.current
        if (current === null) return
        const server = current.servers.find(candidate => candidate.key === key)
        if (server === undefined) return
        const next = typeof patch === 'function' ? patch(server) : patch
        const changed = Object.keys(next).some(field => !same(server[field], next[field]))
        if (!changed) return
        const nextDraft = {
          ...current,
          servers: current.servers.map(candidate => (candidate.key === key ? { ...candidate, ...next } : candidate)),
        }
        draftRef.current = nextDraft
        dirtyRef.current = true
        setDraft(nextDraft)
        setDirty(true)
        setNotice(null)
      }, [])

      const updateUi = useCallback((key, patch) => {
        const current = draftRef.current
        if (current === null) return
        const nextDraft = {
          ...current,
          servers: current.servers.map(candidate => (candidate.key === key ? { ...candidate, ...patch } : candidate)),
        }
        draftRef.current = nextDraft
        setDraft(nextDraft)
      }, [])

      const updateGlobal = useCallback((patch) => {
        const current = draftRef.current
        if (current === null) return
        const changed = Object.keys(patch).some(field => !same(current[field], patch[field]))
        if (!changed) return
        const nextDraft = { ...current, ...patch }
        draftRef.current = nextDraft
        dirtyRef.current = true
        setDraft(nextDraft)
        setDirty(true)
        setNotice(null)
      }, [])

      const removeServer = useCallback((key) => {
        const current = draftRef.current
        if (current === null) return
        const nextDraft = { ...current, servers: current.servers.filter(candidate => candidate.key !== key) }
        draftRef.current = nextDraft
        dirtyRef.current = true
        setDraft(nextDraft)
        setDirty(true)
        setNotice(null)
      }, [])

      const addServer = useCallback(() => {
        const current = draftRef.current
        if (current === null) return
        const nextDraft = {
          ...current,
          servers: [...current.servers, { ...serverDraft(`mcp-server-${current.servers.length + 1}`, {}), expanded: true }],
        }
        draftRef.current = nextDraft
        dirtyRef.current = true
        setDraft(nextDraft)
        setDirty(true)
        setNotice(null)
      }, [])

      /** True for inputs whose value is typed character by character. */
      const isTextField = target => target?.tagName === 'TEXTAREA'
        || (target?.tagName === 'INPUT' && (target.type === 'text' || target.type === 'search' || target.type === 'url'))

      const save = useCallback(async () => {
        if (draftRef.current === null || !snapshot.editable) return
        if (savingRef.current) {
          pendingSaveRef.current = true
          return
        }
        // An incomplete draft is a normal editing state: the header already
        // shows "incomplete configuration"; do not toast on every blur.
        if (validateDraft(draftRef.current, t) !== null) return
        const config = configFromDraft(draftRef.current)
        savingRef.current = true
        setSaving(true)
        setNotice(null)
        let applied = false
        let lost = false
        try {
          await api(CONFIG_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ config }),
          })
          applied = true
        } catch (error) {
          lost = true
          try {
            const state = await loadState({ attempts: 6 })
            applied = same(state.config, config)
            if (applied) applyState(state, { force: false })
          } catch {
            applied = false
          }
          if (!applied) {
            setNotice({ tone: 'bad', text: `${t('statusError')}: ${error instanceof Error ? error.message : String(error)}` })
          }
        }
        if (applied) {
          const current = draftRef.current
          const stillSame = current !== null && same(configFromDraft(current), config)
          if (stillSame) {
            dirtyRef.current = false
            setDirty(false)
          }
          if (lost) setNotice({ tone: 'warn', text: t('statusSaved') })
          const renamed = current !== null && current.servers.some(server => server.name.trim() !== server.originalName)
          if (renamed) {
            // A rename changes the runtime name every card resolves against.
            await load({ force: true, attempts: 6 })
          } else {
            // Same configuration: refresh only the live status, so the field
            // being edited keeps focus instead of remounting the card.
            appliedConfigRef.current = canonical(config)
            await load({ force: false, attempts: 6 })
          }
        }
        savingRef.current = false
        setSaving(false)
        if (applied && pendingSaveRef.current) {
          pendingSaveRef.current = false
          if (dirtyRef.current) saveRef.current?.()
        }
      }, [applyState, load, snapshot.editable, t])
      saveRef.current = save

      /** Persist now: every completed interaction calls this instead of a timer. */
      const commit = useCallback(() => {
        if (draftRef.current === null || !snapshot.editable) return
        if (savingRef.current) {
          pendingSaveRef.current = true
          return
        }
        void saveRef.current?.()
      }, [snapshot.editable])

      const reload = useCallback(async () => {
        setNotice(null)
        await load({ force: true, attempts: 3 })
      }, [load])

      const act = useCallback(async (action, serverName) => {
        if (typeof serverName !== 'string') return
        setBusy(true)
        setNotice(null)
        try {
          const result = await api(ACTION_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, server: serverName }),
          })
          if (action === 'authorize' && result.server?.authorizationUrl) {
            setNotice({ tone: 'warn', text: `${t('pending')} — ${result.server.authorizationUrl}` })
          }
          await load({ force: false, attempts: 3 })
        } catch (error) {
          setNotice({ tone: 'bad', text: error instanceof Error ? error.message : String(error) })
        } finally {
          setBusy(false)
        }
      }, [load, t])

      const runtimeByName = useMemo(() => {
        const map = new Map()
        for (const server of snapshot.servers) map.set(server.name, server)
        return map
      }, [snapshot.servers])

      const duplicates = useMemo(() => {
        if (draft === null) return new Set()
        const counts = new Map()
        for (const server of draft.servers) {
          const name = server.name.trim().toLowerCase()
          counts.set(name, (counts.get(name) ?? 0) + 1)
        }
        return new Set([...counts.entries()].filter(([, count]) => count > 1).map(([name]) => name))
      }, [draft])

      const invalid = draft !== null && validateDraft(draft, t) !== null
      const saveState = saving ? 'saving'
        : dirty && invalid ? 'invalid'
        : dirty ? 'dirty'
          : 'saved'
      const saveLabel = saveState === 'saving' ? t('statusSaving')
        : saveState === 'invalid' ? t('statusInvalid')
          : saveState === 'dirty' ? t('statusDirty')
            : t('statusSaved')

      const styles = h('style', {}, CSS)

      if (snapshot.loading && draft === null) {
        return h('div', { className: 'mcx' }, styles, h('p', { className: 'mcx-hint' }, '…'))
      }
      if (snapshot.error !== null && draft === null) {
        return h('div', { className: 'mcx' }, styles,
          h('p', { className: 'mcx-error-text' }, `${t('loadFailed')} ${snapshot.error}`),
          h('button', { type: 'button', className: 'mcx-button', onClick: () => { void load({ force: true }) } }, t('retry')))
      }
      if (draft === null) return h('div', { className: 'mcx' }, styles)
      if (!snapshot.editable) {
        return h('div', { className: 'mcx' }, styles,
          h('h3', { className: 'mcx-title' }, t('title')),
          h('p', { className: 'mcx-subtitle' }, snapshot.reason === undefined ? t('noEditor') : snapshot.reason))
      }

      return h('div', {
        className: 'mcx',
        onBlurCapture: event => {
          if (!isTextField(event.target)) return
          // A control that commits on click takes over from the blur.
          if (event.relatedTarget?.closest?.('[data-commit]')) return
          if (dirtyRef.current) commit()
        },
        onClick: event => {
          if (event.target?.closest?.('[data-commit]') && dirtyRef.current) commit()
        },
        onChange: event => {
          const tag = event.target?.tagName
          const type = event.target?.type
          if ((tag === 'SELECT' || (tag === 'INPUT' && (type === 'checkbox' || type === 'radio'))) && dirtyRef.current) commit()
        },
      }, styles,
        h('div', { className: 'mcx-page-head' },
          h('h3', { className: 'mcx-title' }, t('tabMcp')),
          h('div', { className: 'mcx-head-actions' },
            h('span', {
              className: `mcx-save-state${saveState === 'saving' ? ' mcx-save-saving' : ''}${saveState === 'dirty' || saveState === 'invalid' ? ' mcx-save-dirty' : ''}`,
            }, saveLabel),
            h('button', { type: 'button', className: 'mcx-button', disabled: saving, onClick: () => { void reload() } }, t('reload')))),

        notice === null ? null : h('div', { className: `mcx-notice mcx-notice-${notice.tone}` }, notice.text),

        h('div', { className: 'mcx-stack' },
              h('div', { className: 'mcx-options' },
                h('h4', { className: 'mcx-options-title' }, t('globalOptions')),
                h('div', { className: 'mcx-grid' },
                  h('div', { className: 'mcx-field' },
                    h(Check, {
                      checked: draft.failOnStartupError,
                      label: t('failOnStartup'),
                      onChange: value => updateGlobal({ failOnStartupError: value }),
                    }),
                    h('p', { className: 'mcx-hint' }, t('failOnStartupHint'))),
                  h('div', { className: 'mcx-field' },
                    h(Check, {
                      checked: draft.openBrowser,
                      label: t('openBrowser'),
                      onChange: value => updateGlobal({ openBrowser: value }),
                    })))),

              draft.servers.map(server => h(ServerCard, {
                    key: server.key,
                    server,
                    runtime: runtimeByName.get(server.originalName),
                    update: patch => updateServer(server.key, patch),
                    updateUi: patch => updateUi(server.key, patch),
                    remove: () => removeServer(server.key),
                    t,
                    editable: snapshot.editable,
                    act,
                    busy,
                    dupe: duplicates.has(server.name.trim().toLowerCase()),
                    workspaces: snapshot.workspaces,
                    workspaceSupport: snapshot.workspaceSupport,
                  })),

              h('div', { className: 'mcx-footer' },
                h('button', { type: 'button', className: 'mcx-button', disabled: saving, onClick: addServer }, `+ ${t('addServer')}`))))
    }

    /** User skill files share the existing settings page with MCP. */
    function SkillsPanel({ t }) {
      const [items, setItems] = useState(null)
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const busyRef = useRef(false)
      const loadRevision = useRef(0)
      const load = useCallback(async () => {
        const revision = ++loadRevision.current
        try {
          const state = await api(SKILLS_URL)
          if (revision !== loadRevision.current) return
          setItems(state.skills ?? [])
          setError(null)
        } catch (err) {
          if (revision === loadRevision.current) setError(err instanceof Error ? err.message : String(err))
        }
      }, [])
      useEffect(() => {
        void load()
        const timer = setInterval(() => { if (!busyRef.current) void load() }, 8000)
        return () => clearInterval(timer)
      }, [load])
      const toggle = useCallback(async (item, enabled) => {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(true)
        try {
          await api(SKILL_TOGGLE_URL, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: item.id, enabled, version: item.version }) })
          await load()
        } catch (err) {
          await load()
          setError(err instanceof Error ? err.message : String(err))
        } finally { busyRef.current = false; setBusy(false) }
      }, [load])
      return h('div', { className: 'mcx' },
        h('div', { className: 'mcx-page-head' },
          h('h3', { className: 'mcx-title' }, t('skillTitle')),
          h('button', { type: 'button', className: 'mcx-button', disabled: busy, onClick: () => { void load() } }, t('skillRefresh'))),
        error ? h('p', { className: 'mcx-error-text', role: 'alert' }, `${t('skillError')}: ${error}`) : null,
        items === null ? (error ? null : h('p', { className: 'mcx-hint' }, t('skillLoading')))
          : items.length === 0 ? h('p', { className: 'mcx-hint' }, t('skillEmpty'))
            : h('div', { className: 'mcx-stack' }, items.map(item => h('section', { className: 'mcx-options mcx-skill-card', key: item.id },
              h('div', { className: 'mcx-head' },
                h('div', { className: 'mcx-card-title' },
                  h('span', { className: 'mcx-name' }, item.name),
                  h('span', { className: 'mcx-meta-text' }, t(item.source === 'user-dsh' ? 'skillSourceDsh' : 'skillSourceAgents'))),
                h(Check, { checked: item.enabled, disabled: busy || !item.editable,
                  label: t('skillToggle'), onChange: enabled => { void toggle(item, enabled) } })),
              item.description ? h('p', { className: 'mcx-hint' }, item.description) : null,
              item.path ? h('p', { className: 'mcx-meta-text' }, item.path) : null,
              !item.editable ? h('p', { className: 'mcx-error-text' }, item.error ?? t('skillReadonly')) : null))))
    }

    /** Deliberate, version-guarded editing of the two user instruction files. */
    function AgentsPanel({ t, active }) {
      const [documents, setDocuments] = useState(null)
      const [selected, setSelected] = useState('dsh')
      const [loadError, setLoadError] = useState(null)
      const [loading, setLoading] = useState(false)
      const [saving, setSaving] = useState(null)
      const [confirmDelete, setConfirmDelete] = useState(null)
      const initialized = useRef(false)
      const loadingRef = useRef(false)
      const savingRef = useRef(false)
      const revisionRef = useRef(0)
      const load = useCallback(async () => {
        if (loadingRef.current) return
        loadingRef.current = true
        setConfirmDelete(null)
        const revision = ++revisionRef.current
        setLoading(true)
        try {
          const state = await api(AGENTS_DOCUMENTS_URL)
          if (revision !== revisionRef.current) return
          setDocuments(previous => Object.fromEntries((state.documents ?? []).map(doc => {
            const existing = previous?.[doc.id]
            return [doc.id, existing?.dirty ? existing : { ...doc, draft: doc.content ?? '', dirty: false, saveError: null }]
          })))
          setLoadError(null)
        } catch (error) { if (revision === revisionRef.current) setLoadError(error instanceof Error ? error.message : String(error)) }
        finally { loadingRef.current = false; setLoading(false) }
      }, [])
      useEffect(() => {
        if (!active || initialized.current) return
        initialized.current = true
        void load()
      }, [active, load])
      const save = useCallback(async doc => {
        if (savingRef.current) return
        savingRef.current = true
        revisionRef.current++
        setSaving(doc.id)
        try {
          const result = await api(AGENTS_DOCUMENTS_URL, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ id: doc.id, content: doc.draft, version: doc.version, identity: doc.identity }) })
          const saved = result.document
          setDocuments(current => ({ ...current, [doc.id]: { ...saved, draft: saved.content, dirty: false, saveError: null } }))
        } catch (error) {
          setDocuments(current => ({ ...current, [doc.id]: { ...current[doc.id], saveError: error instanceof Error ? error.message : String(error) } }))
        } finally { savingRef.current = false; setSaving(null) }
      }, [])
      const remove = useCallback(async doc => {
        if (savingRef.current || doc.dirty) return
        savingRef.current = true
        revisionRef.current++
        setSaving(doc.id)
        try {
          const result = await api(AGENTS_DOCUMENTS_URL, { method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: 'delete', id: doc.id, version: doc.version, identity: doc.identity, pathVersion: doc.pathVersion }) })
          const removed = result.document
          setDocuments(current => ({ ...current, [doc.id]: { ...removed, draft: removed.content, dirty: false, saveError: null } }))
          setConfirmDelete(null)
        } catch (error) {
          setDocuments(current => ({ ...current, [doc.id]: { ...current[doc.id], deleteError: error instanceof Error ? error.message : String(error) } }))
          setConfirmDelete(null)
        } finally { savingRef.current = false; setSaving(null) }
      }, [])
      const dirty = Object.values(documents ?? {}).some(doc => doc.dirty)
      const doc = documents?.[selected]
      const label = t(selected === 'dsh' ? 'agentsDsh' : 'agentsShared')
      const overLimit = doc && !doc.error && new TextEncoder().encode(doc.draft).length > 256 * 1024
      return h('div', { className: 'mcx mcx--wide' },
        h('div', { className: 'mcx-page-head' },
          h('h3', { className: 'mcx-title' }, t('tabAgents')),
          h('button', { type: 'button', className: 'mcx-button', disabled: loading || saving !== null || dirty, onClick: () => { void load() } }, t('agentsReload'))),
        loadError ? h('p', { className: 'mcx-error-text', role: 'alert' }, `${t('agentsLoadError')}: ${loadError}`) : null,
        documents === null ? (loadError ? null : h('p', { className: 'mcx-hint' }, t('agentsLoading')))
          : h(React.Fragment, null,
            h('div', { className: 'mcx-file-tabs', role: 'tablist', 'aria-label': t('tabAgents') },
              ['dsh', 'agents'].map(id => {
                const name = t(id === 'dsh' ? 'agentsDsh' : 'agentsShared')
                const modified = documents[id]?.dirty === true
                return h('button', { key: id, type: 'button', role: 'tab', 'aria-selected': selected === id,
                  'aria-label': modified ? `${name} — ${t('agentsDirty')}` : name,
                  className: `mcx-file-tab${selected === id ? ' mcx-file-tab-active' : ''}${modified ? ' mcx-file-tab-dirty' : ''}`,
                  onClick: () => { setConfirmDelete(null); setSelected(id) } }, name)
              })),
            !doc ? null : doc.error
              ? h('p', { className: 'mcx-error-text', role: 'alert' }, doc.error)
              : h('section', { className: 'mcx-doc' },
                h('div', { className: 'mcx-doc-head' },
                  h('span', { className: 'mcx-doc-path', title: doc.path }, doc.path),
                  h('span', { className: `mcx-save-state${doc.dirty ? ' mcx-save-dirty' : ''}` },
                    saving === selected ? t(confirmDelete === selected ? 'agentsDeleting' : 'statusSaving') : t(doc.dirty ? 'agentsDirty' : doc.exists ? 'agentsSaved' : 'agentsNotCreated'))),
                h('textarea', { id: `mcx-agents-${selected}`, className: 'mcx-input mcx-mono mcx-textarea mcx-agents-editor',
                  'aria-label': label, value: doc.draft, disabled: saving !== null, spellCheck: false,
                  onChange: event => { const draft = event.target.value; const id = selected; setDocuments(current => ({ ...current,
                    [id]: { ...current[id], draft, dirty: draft !== current[id].content, saveError: null, deleteError: null } })) } }),
                h('div', { className: 'mcx-doc-footer' },
                  h('button', { type: 'button', className: 'mcx-button', disabled: saving !== null || overLimit || (!doc.dirty && doc.exists), onClick: () => { void save(doc) } }, t(doc.exists ? 'agentsSave' : 'agentsCreate')),
                  h('button', { type: 'button', className: 'mcx-button', disabled: saving !== null || !doc.dirty,
                    onClick: () => { const id = selected; setDocuments(current => ({ ...current, [id]: { ...current[id], draft: current[id].content, dirty: false, saveError: null } })) } }, t('agentsDiscard')),
                  h('span', { className: 'mcx-doc-spacer' }),
                  h('button', { type: 'button', className: 'mcx-button mcx-danger', disabled: saving !== null || !doc.exists || doc.dirty || loading || typeof doc.pathVersion !== 'string' || confirmDelete === selected,
                    title: doc.exists && typeof doc.pathVersion !== 'string' ? t('agentsDeleteUnavailable') : undefined,
                    onClick: () => setConfirmDelete(selected) }, t('agentsDelete'))),
                confirmDelete === selected ? h('div', { className: 'mcx-doc-footer', role: 'group', 'aria-label': t('agentsDeleteConfirm') },
                  h('span', { className: 'mcx-hint' }, t('agentsDeleteConfirm')),
                  h('span', { className: 'mcx-doc-spacer' }),
                  h('button', { type: 'button', className: 'mcx-button', disabled: saving !== null, onClick: () => setConfirmDelete(null) }, t('agentsDeleteCancel')),
                  h('button', { type: 'button', className: 'mcx-button mcx-danger', disabled: saving !== null || doc.dirty || loading, onClick: () => { void remove(doc) } }, t('agentsDeleteNow'))) : null,
                overLimit ? h('p', { className: 'mcx-error-text mcx-doc-error', role: 'alert' }, t('agentsLimit')) : null,
                doc.saveError ? h('p', { className: 'mcx-error-text mcx-doc-error', role: 'alert' }, `${t('agentsSaveError')}: ${doc.saveError}`) : null,
                doc.deleteError ? h('p', { className: 'mcx-error-text mcx-doc-error', role: 'alert' }, `${t('agentsDeleteError')}: ${doc.deleteError}`) : null)))
    }

    function CapabilityPanel({ t, ...props }) {
      const [tab, setTab] = useState('mcp')
      return h('div', null, h('style', {}, CSS),
        h('div', { className: 'mcx-subtabs mcx-primary-tabs', role: 'tablist' },
          ['mcp', 'skills', 'agents'].map(id => h('button', { key: id, type: 'button', role: 'tab',
            'aria-selected': tab === id, className: `mcx-subtab${tab === id ? ' mcx-subtab-active' : ''}`,
            onClick: () => setTab(id) }, t(id === 'mcp' ? 'tabMcp' : id === 'skills' ? 'tabSkills' : 'tabAgents')))),
        h('div', { hidden: tab !== 'mcp' }, h(Panel, { ...props, t })),
        h('div', { hidden: tab !== 'skills' }, h(SkillsPanel, { t })),
        h('div', { hidden: tab !== 'agents' }, h(AgentsPanel, { t, active: tab === 'agents' })))
    }

    /**
     * Wrap the page so its copy follows the Host language even when the slot
     * does not inject a translator: the locale service is subscribed here.
     */
    function LocalePanel(props) {
      const { locale } = props
      const [, setRevision] = useState(0)
      useEffect(() => {
        if (typeof locale?.subscribe !== 'function') return undefined
        return locale.subscribe(() => setRevision(revision => revision + 1))
      }, [locale])
      const t = useMemo(() => (typeof locale?.bind === 'function' ? locale.bind(NS) : key => key), [locale])
      return h(CapabilityPanel, { ...props, t })
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'mcp-connector: dictionaries')
        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'mcp-connector',
          order: 25,
          label: () => t('title'),
        }, props => h(LocalePanel, { ...props, locale: ctx.locale }))), 'mcp-connector: settings page')
      },
    }
  },
})
