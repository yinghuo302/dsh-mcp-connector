/**
 * dsh-mcp-connector — a general-purpose MCP connector for DeepSeek Harness.
 *
 * One plugin instance owns any number of MCP servers. Each server is one of:
 *
 * - `stdio` — a local child process;
 * - `streamable-http` (`http`) — the current HTTP transport;
 * - `sse` — the legacy HTTP+SSE transport.
 *
 * HTTP servers can authenticate with a static bearer token or with a full OAuth
 * 2.1 authorization-code flow (discovery, dynamic client registration, PKCE,
 * refresh, issuer binding) whose tokens are stored as a Host credential record.
 * Every discovered tool resolves to its own authorization policy — `allow`,
 * `ask`, `deny`, or `off` — enforced before dispatch through
 * `tools/pre-execute`.
 *
 * @module dsh-mcp-connector
 */

import { normalizeConfig } from './src/config.js'
import { ServerConnection } from './src/connection.js'
import { policyDecision } from './src/policy.js'
import { registerApi } from './src/api.js'
import { installTurnContext } from './src/turn-context.js'
import { installRuntimeContext } from './src/runtime-context.js'
import { installLifecycle } from './src/lifecycle.js'
import { installRecovery } from './src/recovery.js'
import { installFileRuntime, isWithinWorkspace } from './src/file-runtime.js'
import { installAgentsInstructions } from './src/agents-instructions.js'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'mcp-connector'

/** Services required by this plugin. */
export const inject = ['tools']

/** Credential-record scope owned by this plugin. */
const SCOPE = 'mcp-connector'

/**
 * Build the plugin's logger from the ambient Cordis logger service.
 * @param ctx - plugin context.
 * @returns a logger with the four severity methods.
 */
function createLogger(ctx) {
  const service = ctx.logger
  const log = typeof service === 'function' ? service('mcp-connector') : service
  return {
    debug: (...args) => log.debug?.(...args),
    info: (...args) => log.info?.(...args),
    warn: (...args) => log.warn?.(...args),
    error: (...args) => log.error?.(...args),
  }
}

/** Resolve after `ms` without keeping the process alive. @param ms - delay. */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms).unref())
}

/**
 * Mount supervised MCP connections and the per-tool policy gate.
 * @param ctx - plugin context carrying the tool registry.
 * @param config - the Loader row's configuration.
 * @returns startup readiness after the first connection round settles.
 */
export async function apply(ctx, config) {
  installAgentsInstructions(ctx, { logger: createLogger(ctx) })
  if (typeof ctx.plugin !== 'function') return mountConnector(ctx, config)
  await installFileRuntime(ctx, config, mountConnector)
}

export async function mountConnector(ctx, config, fileOptions = {}) {
  const normalized = normalizeConfig(config)
  const credentials = ctx.get('credentials')
  const log = createLogger(ctx)

  const connections = normalized.servers.map(entry => new ServerConnection({ ctx, entry, credentials, scope: SCOPE, logger: log }))
  for (const project of fileOptions.projectServers ?? []) {
    const [entry] = normalizeConfig({ servers: { [project.name]: project.config }, openBrowser: config?.openBrowser }).servers
    const projectScope = `${SCOPE}-project-${createHash('sha256').update(project.root).digest('hex').slice(0, 16)}`
    connections.push(new ServerConnection({ ctx, entry, credentials, scope: projectScope, logger: log, projectRoot: project.root }))
  }

  /** Look up one configured connection by name. @param serverName - server key. */
  const find = (serverName) => {
    if (typeof serverName !== 'string' || serverName === '') {
      throw new Error(`a server name is required; configured servers: ${connections.map(c => c.entry.name).join(', ') || '(none)'}`)
    }
    const connection = connections.find(candidate => candidate.entry.name === serverName)
    if (connection === undefined) {
      throw new Error(
        `unknown MCP server "${serverName}"; configured servers: ${connections.map(c => c.entry.name).join(', ') || '(none)'}`,
      )
    }
    return connection
  }

  ctx.effect(() => async () => {
    for (const dispose of scopeRestrictions.values()) {
      try { dispose() } catch { /* the agent scope may already be gone */ }
    }
    scopeRestrictions.clear()
    for (const connection of connections) connection.onToolsChanged = undefined
    await Promise.allSettled(connections.map(connection => connection.dispose()))
  }, 'mcp-connector: server connections')

  // ---- Workspace scope -------------------------------------------------
  // A server scoped to workspaces keeps its tools registered globally and hides
  // them from every agent whose session runs elsewhere; the scope is the set of
  // workspace directories the user selected.
  const agents = ctx.get('agents')
  const workingDirectory = ctx.get('workingDirectory')
  /** @type {Map<string, () => void>} agent id to its live restriction. */
  const scopeRestrictions = new Map()

  /**
   * The directory an agent's session runs in.
   * @param agent - live agent.
   * @returns the absolute directory, or undefined when unknown.
   */
  const sessionDirectory = (agent) => {
    try {
      const directory = workingDirectory?.get?.(agent.session)
      if (typeof directory === 'string' && directory !== '') return directory
    } catch { /* fall back to the session header */ }
    const header = agent.session?.header
    return typeof header?.cwd === 'string' && header.cwd !== '' ? header.cwd : undefined
  }

  /**
   * Whether one server is visible to a session in this directory.
   * @param connection - the server.
   * @param directory - the session's directory.
   * @returns true when the server applies there.
   */
  const scopeAllows = (connection, directory) => {
    const projectRoot = connection.projectRoot
    if (projectRoot !== undefined) {
      if (typeof directory !== 'string') return false
      const target = resolve(directory)
      return isWithinWorkspace(projectRoot, target) && !(fileOptions.projectRoots ?? []).some(root =>
        root !== projectRoot && root.length > projectRoot.length && isWithinWorkspace(projectRoot, root) && isWithinWorkspace(root, target))
    }
    const scope = connection.entry.scope
    if (scope.mode === 'global') return true
    if (typeof directory !== 'string' || directory === '') return false
    const normalized = directory.replace(/[\\/]+$/, '') || directory
    return scope.paths.includes(normalized)
  }

  // A delegation policy is generic: no server-specific tool names or prompts.
  const scopedDirectory = (connection, agent) => connection.projectRoot !== undefined
    ? agent?.session?.header?.cwd
    : sessionDirectory(agent ?? {})
  const projectFor = (name, agent) => connections.find(candidate => candidate.projectRoot !== undefined
    && candidate.entry.name === name && scopeAllows(candidate, agent?.session?.header?.cwd))
  const agentAllows = (connection, agent) => {
    if (connection.projectRoot === undefined && projectFor(connection.entry.name, agent)) return false
    if (!scopeAllows(connection, scopedDirectory(connection, agent))) return false
    if (connection.entry.delegation !== 'deny') return true
    const header = agent?.session?.header
    return header !== undefined && header.origin === undefined
      && (header.delegationDepth === undefined || header.delegationDepth === 0)
  }

  await installLifecycle(ctx, connections, agentAllows, log, (connection, agent) => scopeAllows(connection, scopedDirectory(connection, agent)))
  await installRuntimeContext(ctx, connections, agentAllows)
  await installTurnContext(ctx, connections, agentAllows, log)
  const recovery = await installRecovery(ctx, connections, normalized.recoveries ?? [], agentAllows, log)

  ctx.inject(['systemPrompt'], (inner) => {
    for (const connection of connections) {
      inner.systemPrompt.section({
        name: `mcp-connector:${connection.entry.name}${connection.projectRoot === undefined ? '' : `:${createHash('sha256').update(connection.projectRoot).digest('hex').slice(0, 16)}`}`,
        order: inner.systemPrompt.getSectionOrder('MCP_SERVERS'),
        interpolate: false,
        text: ({ agent } = {}) => agentAllows(connection, agent)
          && [...connection.policies.values()].some(policy => policy === 'allow' || policy === 'ask')
          ? connection.instructions : '',
      })
    }
  })

  /**
   * Recompute one agent's hidden tool set.
   * @param agent - live agent.
   */
  const applyAgentScope = (agent) => {
    if (agent?.ctx === undefined || agent?.session === undefined) return
    const previous = scopeRestrictions.get(agent.id)
    if (previous !== undefined) {
      try { previous() } catch { /* scope already disposed */ }
      scopeRestrictions.delete(agent.id)
    }
    const denied = [...new Set(connections.filter(c => c.projectRoot === undefined && !agentAllows(c, agent)).flatMap(c => c.toolNames))]
    const disposers = []
    try {
      if (denied.length) disposers.push(agent.ctx.tools.restrict({ deny: denied }))
      for (const connection of connections) {
        if (connection.projectRoot === undefined || !agentAllows(connection, agent)) continue
        for (const definition of connection.scopedDefinitions.values()) disposers.push(agent.ctx.tools.register(definition))
      }
    } catch (error) {
      log.warn(`could not apply a workspace scope to session ${agent.id}: ${error instanceof Error ? error.message : String(error)}`)
    }
    if (disposers.length) scopeRestrictions.set(agent.id, () => { for (const dispose of disposers.reverse()) dispose() })
  }

  /** Recompute every live agent's scope. */
  const applyAgentScopes = () => {
    for (const agent of agents?.list?.() ?? []) applyAgentScope(agent)
  }

  ctx.effect(() => ctx.on('agent/created', ({ agent }) => {
    applyAgentScope(agent)
  }), 'mcp-connector: workspace scope')
  ctx.effect(() => ctx.on('agent/disposed', ({ agent }) => {
    const dispose = scopeRestrictions.get(agent.id)
    scopeRestrictions.delete(agent.id)
    try { dispose?.() } catch { /* the agent scope may already be gone */ }
  }), 'mcp-connector: disposed workspace scope')

  for (const connection of connections) connection.onToolsChanged = applyAgentScopes

  // Per-tool authorization: a policy match short-circuits with ask/deny; an
  // allow result delegates so other plugins' gates still run.
  ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
    const candidates = connections.filter(connection => connection.policies.has(exec.name))
    if (!candidates.length) return next()
    const connection = candidates.find(candidate => candidate.projectRoot !== undefined && scopeAllows(candidate, exec.agent?.session?.header?.cwd))
      ?? candidates.find(candidate => candidate.projectRoot === undefined)
      ?? candidates[0]
    if (!agentAllows(connection, exec.agent)) {
      return { kind: 'deny', reason: 'This MCP server is not available to this agent.',
        info: { name: 'McpConnectorScopeError', code: 'MCP_CONNECTOR_SCOPE_DENIED' } }
    }
    const decision = policyDecision(connection.policies.get(exec.name), exec.name)
    return decision === undefined ? next() : decision
  }, { prepend: true }), 'mcp-connector: per-tool policy')

  // Host half of the browser configuration panel (Settings → MCP connector).
  registerApi(ctx, { rawConfig: config ?? {}, connections: connections.filter(c => c.projectRoot === undefined), find, logger: log, recovery, store: fileOptions.store })

  if (connections.length === 0) {
    log.info('no MCP servers configured; add them under "servers" in this plugin\'s config')
    return
  }
  log.info(`connecting ${connections.length} MCP server(s): ${connections.map(c => c.entry.name).join(', ')}`)

  await Promise.all(connections.map(async (connection) => {
    if (!connection.entry.enabled) return
    const started = connection.start()
    // Never let one unreachable server hold plugin activation forever; the
    // attempt continues in the background and publishes its status.
    const timedOut = delay(connection.entry.startupTimeoutMs + 5_000).then(() => 'timeout')
    const outcome = await Promise.race([started.then(() => 'settled'), timedOut])
    if (outcome === 'timeout') {
      log.warn(`server "${connection.entry.name}" is still starting; continuing without waiting for it`)
    }
  }))

  applyAgentScopes()
  await recovery?.run()

  if (normalized.failOnStartupError) {
    const failed = connections.find(connection => connection.startupError !== undefined)
    if (failed !== undefined) {
      throw new Error(
        `mcp-connector: server "${failed.entry.name}" failed to start: ${failed.status.lastError ?? String(failed.startupError)}`,
        { cause: failed.startupError },
      )
    }
  }
}
