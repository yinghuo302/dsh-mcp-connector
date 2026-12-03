import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { API_PATHS, registerApi } from '../src/api.js'
import { createFakeContext, createWebHarness, invokeRoute } from './helpers/fake-ctx.js'

/** Build a plugin-shaped context with the panel services. */
function harness({ editable = true, rejection = undefined, auth = 'Bearer test', workspaces = [], recovery, store, skillManager, agentsDocuments } = {}) {
  const entry = { id: 'include:mcp-connector' }
  const web = createWebHarness({ authenticated: auth === 'Bearer test' })
  if (rejection !== undefined) web.connection.requestRejection = () => rejection
  const edits = []
  const editor = editable
    ? {
        configuration: () => [{ entry, inherited: { servers: {} }, override: { servers: {} } }],
        async edit(target, change) {
          const next = change({ servers: {} }, { servers: {} })
          edits.push(next)
          return undefined
        },
      }
    : undefined
  const connections = [{
    entry: { name: 'fix' },
    snapshot: () => ({ name: 'fix', transport: 'stdio', state: 'connected', toolCount: 1, tools: [] }),
    authorize: async () => ({ name: 'fix', state: 'authorizing', authorizationUrl: 'https://auth.example/x' }),
    logout: async () => ({ name: 'fix', state: 'idle' }),
    reconnect: async () => ({ state: 'connected' }),
  }]
  const find = (name) => {
    if (name !== 'fix') throw new Error(`unknown MCP server "${String(name)}"`)
    return connections[0]
  }
  const { ctx, effects } = createFakeContext({
    services: {
      webServer: web.webServer,
      connection: web.connection,
      configEditor: editor,
      workspaceRegistry: { list: () => workspaces },
    },
  })
  ctx.fiber = { entry }
  registerApi(ctx, {
    rawConfig: { servers: { fix: { command: 'node' } } },
    connections,
    find,
    logger: { warn() {} },
    recovery,
    store,
    skillManager,
    agentsDocuments,
  })
  return { ctx, web, edits, effects, entry }
}

describe('management API', () => {
  it('guards AGENTS.md reads and writes with the host trust fence', async () => {
    const calls = []
    const agentsDocuments = { async read(id) { calls.push(['read', id]); return { id, content: 'test', version: 'v1', identity: 'id' } },
      async save(...args) { calls.push(['save', ...args]); return { id: args[0], content: args[1], version: 'v2' } },
      async remove(...args) { calls.push(['remove', ...args]); return { id: args[0], exists: false } } }
    const denied = harness({ auth: 'none', agentsDocuments }), deniedRoute = denied.web.routes.get(API_PATHS.agentsDocuments)
    assert.equal((await invokeRoute(deniedRoute)).status, 401)
    assert.equal((await invokeRoute(deniedRoute, { method: 'POST', body: { id: 'dsh', content: 'secret', version: 'v1', identity: 'id' } })).status, 401)
    assert.equal((await invokeRoute(deniedRoute, { method: 'POST', body: { action: 'delete', id: 'dsh', version: 'v1', identity: 'id', pathVersion: 'p' } })).status, 401)
    assert.deepEqual(calls, [])
    const { web } = harness({ agentsDocuments }), route = web.routes.get(API_PATHS.agentsDocuments)
    const state = await invokeRoute(route)
    assert.deepEqual(state.body.documents.map(d => d.id), ['dsh', 'agents'])
    assert.equal((await invokeRoute(route, { method: 'POST', body: { id: '../other', content: 'x', version: null, identity: 'id' } })).status, 400)
    const saved = await invokeRoute(route, { method: 'POST', body: { id: 'agents', content: 'new', version: 'v1', identity: 'id' } })
    assert.equal(saved.status, 200); assert.deepEqual(calls.at(-1), ['save', 'agents', 'new', 'v1', 'id'])
    assert.equal((await invokeRoute(route, { method: 'POST', body: { action: 'delete', id: '../other', version: 'v1', identity: 'id', pathVersion: 'p' } })).status, 400)
    assert.equal((await invokeRoute(route, { method: 'POST', body: { action: 'delete', id: 'dsh', version: 'v1', identity: 'id' } })).status, 400)
    const removed = await invokeRoute(route, { method: 'POST', body: { action: 'delete', id: 'dsh', version: 'v1', identity: 'id', pathVersion: 'p' } })
    assert.equal(removed.status, 200); assert.equal(removed.body.document.exists, false)
    assert.deepEqual(calls.at(-1), ['remove', 'dsh', 'v1', 'id', 'p'])
  })
  it('returns deletion conflicts without falling back to another deletion method', async () => {
    let attempts = 0
    const agentsDocuments = { async remove() { attempts++; throw Error('AGENTS.md changed; reload') } }
    const { web } = harness({ agentsDocuments })
    const response = await invokeRoute(web.routes.get(API_PATHS.agentsDocuments), { method: 'POST', body: { action: 'delete', id: 'agents', version: 'v', identity: 'i', pathVersion: 'p' } })
    assert.equal(response.status, 409)
    assert.match(response.body.error, /changed/)
    assert.equal(attempts, 1)
  })
  it('reports one inaccessible AGENTS.md without hiding the other', async () => {
    const agentsDocuments = { async read(id) { if (id === 'dsh') throw Error('permission denied'); return { id, content: 'ok' } } }
    const { web } = harness({ agentsDocuments })
    const result = await invokeRoute(web.routes.get(API_PATHS.agentsDocuments))
    assert.equal(result.status, 200)
    assert.match(result.body.documents[0].error, /permission denied/)
    assert.equal(result.body.documents[1].content, 'ok')
  })
  it('protects skill list and toggle and validates inputs', async () => {
    const calls = []
    const skillManager = { list: async () => ({ skills: [{ id: 'x' }] }), toggle: async (...args) => { calls.push(args); return { id: args[0], enabled: args[1] } } }
    const denied = harness({ auth: 'none', skillManager })
    assert.equal((await invokeRoute(denied.web.routes.get(API_PATHS.skills))).status, 401)
    assert.equal((await invokeRoute(denied.web.routes.get(API_PATHS.skillToggle), { method: 'POST', body: { id: 'x', enabled: false, version: 'v' } })).status, 401)
    const { web } = harness({ skillManager })
    assert.deepEqual((await invokeRoute(web.routes.get(API_PATHS.skills))).body.skills, [{ id: 'x' }])
    assert.equal((await invokeRoute(web.routes.get(API_PATHS.skillToggle), { method: 'POST', body: { id: 'x', enabled: 'false', version: 'v' } })).status, 400)
    const toggled = await invokeRoute(web.routes.get(API_PATHS.skillToggle), { method: 'POST', body: { id: 'x', enabled: false, version: 'v' } })
    assert.equal(toggled.status, 200)
    assert.deepEqual(calls, [['x', false, 'v']])
  })
  it('keeps recovery inspection and retry behind the private host fence', async () => {
    const calls = [], recovery = { inspect: async (...args) => (calls.push(args), { sessionId: args[1], expected: {} }),
      run: async () => { calls.push('retry') }, status: () => ({ blockedSessions: [] }) }
    const denied = harness({ auth: 'none', recovery })
    assert.equal((await invokeRoute(denied.web.routes.get(API_PATHS.action), { method: 'POST', body: { action: 'inspect-recovery', server: 'fix', sessionId: 'chat' } })).status, 401)
    assert.equal(calls.length, 0)
    const { web } = harness({ recovery }), route = web.routes.get(API_PATHS.action)
    const inspected = await invokeRoute(route, { method: 'POST', body: { action: 'inspect-recovery', server: 'fix', sessionId: 'chat' } })
    assert.equal(inspected.status, 200); assert.equal(inspected.body.review.sessionId, 'chat'); assert.deepEqual(calls, [['fix', 'chat']])
    const retried = await invokeRoute(route, { method: 'POST', body: { action: 'retry-recovery', server: 'fix' } })
    assert.equal(retried.status, 200); assert.deepEqual(retried.body.recovery.blockedSessions, [])
  })
  it('returns the editable config and live server state', async () => {
    const { web } = harness()
    const response = await invokeRoute(web.routes.get(API_PATHS.state))
    assert.equal(response.status, 200)
    assert.equal(response.body.ok, true)
    assert.equal(response.body.editable, true)
    assert.deepEqual(response.body.config, { servers: {} })
    assert.equal(response.body.servers[0].state, 'connected')
    assert.equal(response.body.workspaceSupport, true)
    assert.deepEqual(response.body.workspaces, [])
  })

  it('lists the workspaces a server can be scoped to', async () => {
    const { web } = harness({ workspaces: [{ id: 'w1', title: 'Project', path: '/work/project' }] })
    const response = await invokeRoute(web.routes.get(API_PATHS.state))
    assert.deepEqual(response.body.workspaces, [{ id: 'w1', title: 'Project', path: '/work/project' }])
    assert.equal(response.body.workspaceSupport, true)
  })

  it('reports the config as read-only when no editor is mounted', async () => {
    const { web } = harness({ editable: false })
    const response = await invokeRoute(web.routes.get(API_PATHS.state))
    assert.equal(response.body.editable, false)
    assert.match(response.body.reason, /no configuration editor/)
    assert.deepEqual(response.body.config, { servers: { fix: { command: 'node' } } })
  })

  it('rejects an unauthenticated request', async () => {
    const { web } = harness({ auth: 'none' })
    const response = await invokeRoute(web.routes.get(API_PATHS.state), { headers: { authorization: '' } })
    assert.equal(response.status, 401)
    assert.equal(response.body.ok, false)
  })

  it('rejects a method that the route does not serve', async () => {
    const { web } = harness()
    const response = await invokeRoute(web.routes.get(API_PATHS.config), { method: 'GET' })
    assert.equal(response.status, 405)
  })

  it('refuses an invalid configuration with the validation message', async () => {
    const { web, edits } = harness()
    const response = await invokeRoute(web.routes.get(API_PATHS.config), {
      method: 'POST',
      body: { config: { servers: { bad: { transport: 'stdio' } } } },
    })
    assert.equal(response.status, 400)
    assert.match(response.body.error, /servers\.bad\.command/)
    assert.equal(edits.length, 0)
  })

  it('persists a valid configuration through the editor', async () => {
    const { web, edits } = harness()
    const next = { servers: { fix: { command: 'node', args: ['server.mjs'] } } }
    const response = await invokeRoute(web.routes.get(API_PATHS.config), { method: 'POST', body: { config: next } })
    assert.equal(response.status, 200)
    assert.equal(response.body.ok, true)
    assert.deepEqual(edits, [next])
  })

  it('uses the file store rather than the profile editor when available', async () => {
    const saved = []
    const store = { config: { servers: { old: { command: 'old' } } }, async save(config) { saved.push(config); this.config = config } }
    const { web, edits } = harness({ store, editable: false })
    const state = await invokeRoute(web.routes.get(API_PATHS.state))
    assert.equal(state.body.editable, true)
    assert.deepEqual(state.body.config, store.config)
    const next = { servers: { new: { command: 'node' } } }
    const response = await invokeRoute(web.routes.get(API_PATHS.config), { method: 'POST', body: { config: next } })
    assert.equal(response.status, 200)
    assert.deepEqual(saved, [next])
    assert.deepEqual(edits, [])
  })

  it('rejects a malformed body', async () => {
    const { web } = harness()
    const response = await invokeRoute(web.routes.get(API_PATHS.config), { method: 'POST', body: { nope: true } })
    assert.equal(response.status, 400)
  })

  it('dispatches authorize, logout, and reconnect actions', async () => {
    const { web } = harness()
    const route = web.routes.get(API_PATHS.action)
    const authorized = await invokeRoute(route, { method: 'POST', body: { action: 'authorize', server: 'fix' } })
    assert.equal(authorized.body.server.state, 'authorizing')
    const loggedOut = await invokeRoute(route, { method: 'POST', body: { action: 'logout', server: 'fix' } })
    assert.equal(loggedOut.body.server.state, 'idle')
    const reconnected = await invokeRoute(route, { method: 'POST', body: { action: 'reconnect', server: 'fix' } })
    assert.equal(reconnected.body.server.state, 'connected')
  })

  it('reports an unknown server and an unknown action', async () => {
    const { web } = harness()
    const route = web.routes.get(API_PATHS.action)
    const missing = await invokeRoute(route, { method: 'POST', body: { action: 'reconnect', server: 'nope' } })
    assert.equal(missing.status, 400)
    assert.match(missing.body.error, /unknown MCP server/)
    const unknown = await invokeRoute(route, { method: 'POST', body: { action: 'explode', server: 'fix' } })
    assert.match(unknown.body.error, /Unknown action/)
  })
})
