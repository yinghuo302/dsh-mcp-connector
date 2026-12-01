import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { mountConnector } from '../index.js'

const fixture = fileURLToPath(new URL('./fixtures/stdio-server.mjs', import.meta.url))
test('real DSH registry resolves project shadows per agent', async t => {
  const base = process.env.DSH_NODE_MODULES
  if (!base) return t.skip('DSH_NODE_MODULES not set')
  const load = path => import(pathToFileURL(join(base, '@deepseek-ai', path, 'lib/index.js')).href)
  const [{ Context }, { ToolRuntime }, { createScope }] = await Promise.all([load('cordis'), load('dsh-tools'), load('dsh-scope')])
  const ctx = new Context()
  ctx.provide('systemPrompt', { tools() {}, section() {}, getSectionOrder() { return 0 } })
  const toolFiber = await ctx.plugin(ToolRuntime)
  const agents = ['/work/a', '/work/b', '/other'].map((cwd, i) => ({ id: `agent-${i}`, session: { header: { cwd } } }))
  let scopes
  const agentFiber = await ctx.plugin({ name: 'agent-scope-test', inject: ['tools'], apply(inner) {
    scopes = agents.map(agent => createScope(inner, agent))
    agents.forEach((agent, i) => { agent.ctx = scopes[i].ctx })
  } })
  ctx.provide('agents', { list: () => agents })
  const marker = { name: 'marker_scope_test', description: 'marker', parameters: { type: 'object', properties: {} }, output: { schema: { type: 'object', properties: {} }, render: () => [] }, async execute() { return {} } }
  const removeMarker = agents[0].ctx.tools.register(marker)
  assert.ok(ctx.tools.get('marker_scope_test', agents[0]))
  removeMarker()
  const baseServer = { command: process.execPath, args: [fixture], reconnect: { enabled: false } }
  const config = { servers: { shared: { ...baseServer, env: { FIXTURE_ECHO_PREFIX: 'global' } } } }
  const projects = ['/work/a', '/work/b'].map((root, i) => ({ root, name: 'shared', config: { ...baseServer, env: { FIXTURE_ECHO_PREFIX: `project-${i}` } } }))
  projects.push({ root: '/work/a', name: 'davinci-resolve', config: baseServer })
  let fiber
  try {
    fiber = await ctx.plugin({ name: 'scoped-connector-test', inject: ['tools'], apply: inner => {
      assert.ok(inner.get('agents'), 'agents service must be visible to connector')
      return mountConnector(inner, config, { projectServers: projects, projectRoots: projects.map(p => p.root) })
    } })
    const name = 'mcp__shared__echo'
    assert.ok(ctx.tools.schemas(agents[0]).some(schema => schema.name === 'mcp__davinci-resolve__echo'))
    assert.ok(!ctx.tools.schemas(agents[1]).some(schema => schema.name === 'mcp__davinci-resolve__echo'))
    assert.ok(!ctx.tools.schemas(agents[2]).some(schema => schema.name === 'mcp__davinci-resolve__echo'))
    for (const [i, agent] of agents.entries()) {
      assert.ok(ctx.tools.schemas(agent).some(schema => schema.name === name))
      const result = await ctx.tools.execute({ callId: `test-${i}`, name, arguments: { text: 'ok' }, agent, signal: AbortSignal.timeout(5000) })
      assert.equal(result.isError, false, JSON.stringify(result))
      assert.equal(result.content[0].text, `${i === 2 ? 'global' : `project-${i}`}:ok`)
      assert.ok(ctx.tools.schemas(agent).every(schema => !schema.name.startsWith('mcp_connector_')))
    }
  } finally {
    await fiber?.dispose()
    await Promise.all(scopes.map(scope => scope.dispose()))
    await agentFiber.dispose()
    await toolFiber.dispose()
  }
})
