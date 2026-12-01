import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rename, unlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'node:test'
import { installFileRuntime } from '../src/file-runtime.js'
import { mountConnector } from '../index.js'
import { createFakeContext, waitFor } from './helpers/fake-ctx.js'

const fixture = fileURLToPath(new URL('./fixtures/stdio-server.mjs', import.meta.url))
function agent(id, cwd) {
  const restrictions = [], scoped = new Map()
  return { id, session: { header: { cwd } }, restrictions, scoped, ctx: { tools: {
    restrict(filter) { restrictions.push(filter); return () => { const i = restrictions.indexOf(filter); if (i >= 0) restrictions.splice(i, 1) } },
    register(definition) {
      if (scoped.has(definition.name)) throw new Error(`duplicate scoped tool ${definition.name}`)
      scoped.set(definition.name, definition)
      return () => scoped.delete(definition.name)
    },
  } } }
}

it('loads global and distinct workspace servers, isolates calls, reloads and saves only global config', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'connector-runtime-'))
  const home = join(dir, 'home'), a = join(dir, 'a'), b = join(a, 'nested')
  await Promise.all([mkdir(join(home, '.agents'), { recursive: true }), mkdir(b, { recursive: true })])
  const server = { command: process.execPath, args: [fixture], reconnect: { enabled: false } }
  const user = join(home, '.agents', 'mcp.json')
  await writeFile(user, JSON.stringify({ unrelated: { keep: true }, mcpServers: { global: server, shared: { ...server, env: { FIXTURE_ECHO_PREFIX: 'global' }, tools: { default: 'deny' } } } }))
  await writeFile(join(a, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { ...server, env: { FIXTURE_ECHO_PREFIX: 'project-a' } } } }))
  await writeFile(join(b, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { ...server, env: { FIXTURE_ECHO_PREFIX: 'project-b' }, tools: { default: 'ask' } } } }))
  const one = agent('a', a), two = agent('b', b), outside = agent('outside', home)
  const services = { agents: { list: () => [one, two, outside] }, workspaceRegistry: { list: () => [{ path: a }, { path: b }] } }
  const root = createFakeContext({ services })
  let child
  root.ctx.plugin = async plugin => {
    child = createFakeContext({ services })
    try { await plugin.apply(child.ctx) } catch (error) { await child.dispose(); throw error }
    return { dispose: () => child.dispose() }
  }
  let manager
  try {
    manager = await installFileRuntime(root.ctx, {}, mountConnector, { home, cwd: a, intervalMs: 100000 })
    assert.ok(child.tools.has('mcp__global__echo'))
    assert.ok(child.tools.has('mcp__shared__echo'))
    assert.ok(one.scoped.has('mcp__shared__echo'))
    assert.ok(two.scoped.has('mcp__shared__echo'))
    assert.equal(outside.scoped.has('mcp__shared__echo'), false)
    assert.ok(one.restrictions.some(r => r.deny.includes('mcp__shared__echo')))
    assert.ok(two.restrictions.some(r => r.deny.includes('mcp__shared__echo')))
    assert.equal((await child.preExecute('mcp__shared__echo', {}, one)).kind, 'allow')
    assert.equal((await child.preExecute('mcp__shared__echo', {}, two)).kind, 'ask')
    assert.equal((await child.preExecute('mcp__shared__echo', {}, outside)).kind, 'deny')
    const invoke = async (a, definition) => definition.execute({ text: 'x' }, { agent: a, signal: AbortSignal.timeout(5000) })
    assert.equal((await invoke(one, one.scoped.get('mcp__shared__echo'))).content[0].text, 'project-a:x')
    assert.equal((await invoke(two, two.scoped.get('mcp__shared__echo'))).content[0].text, 'project-b:x')
    assert.equal((await invoke(outside, child.tools.get('mcp__shared__echo'))).content[0].text, 'global:x')
    assert.ok([...child.tools.keys()].every(name => !name.startsWith('mcp_connector_')))
    let before = child
    // A transient invalid edit retains the last known-good project tools.
    await writeFile(join(a, '.mcp.json'), '{')
    await manager.refresh()
    assert.equal(child, before)
    assert.ok(one.scoped.has('mcp__shared__echo'))
    assert.ok(two.scoped.has('mcp__shared__echo'))
    // A disabled project entry still shadows the global server, rather than
    // silently falling back to an unexpected global endpoint.
    await writeFile(join(a, '.mcp.json'), JSON.stringify({ mcpServers: { shared: { enabled: false } } }))
    await manager.refresh()
    assert.notEqual(child, before)
    assert.equal(one.scoped.has('mcp__shared__echo'), false)
    assert.ok(one.restrictions.some(r => r.deny.includes('mcp__shared__echo')))
    assert.equal((await child.preExecute('mcp__shared__echo', {}, one)).kind, 'deny')
    before = child
    // Atomic replacement must update tools without an explicit refresh or polling.
    const replacement = join(a, 'replacement.json')
    await writeFile(replacement, JSON.stringify({ mcpServers: {} }))
    await rename(replacement, join(a, '.mcp.json'))
    await waitFor(() => child !== before && child.tools.has('mcp__global__echo')
      && !one.scoped.has('mcp__shared__echo') && two.scoped.has('mcp__shared__echo'),
    { timeoutMs: 8000, what: 'workspace watcher reconciliation' })
    const previous = child
    await writeFile(replacement, JSON.stringify({ unrelated: { keep: true }, mcpServers: { global: server, added: server } }))
    await rename(replacement, user)
    await waitFor(() => child !== previous && child.tools.has('mcp__added__echo'), { timeoutMs: 8000, what: 'user watcher reconciliation' })
    const withAdded = child
    await unlink(join(b, '.mcp.json'))
    await waitFor(() => child !== withAdded && child.tools.has('mcp__added__echo')
      && !one.scoped.has('mcp__shared__echo') && !two.scoped.has('mcp__shared__echo'),
    { timeoutMs: 8000, what: 'workspace file deletion' })
    await manager.store.save({ servers: { global: { ...server, enabled: false } } })
    await manager.refresh()
    const saved = JSON.parse(await readFile(user, 'utf8'))
    assert.deepEqual(saved.unrelated, { keep: true })
    assert.deepEqual(Object.keys(saved.mcpServers), ['global'])
    assert.equal(saved.mcpServers.global.enabled, false)
  } finally { await root.dispose(); await rm(dir, { recursive: true, force: true }) }
})

it('notices creation of a missing user directory and file without polling', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'connector-watch-'))
  const root = createFakeContext()
  let current
  root.ctx.plugin = async plugin => {
    const child = createFakeContext()
    await plugin.apply(child.ctx)
    return { dispose: () => child.dispose() }
  }
  try {
    await installFileRuntime(root.ctx, {}, async (_ctx, config) => { current = config }, { home: dir, cwd: dir, intervalMs: 100000 })
    await mkdir(join(dir, '.agents'))
    await writeFile(join(dir, '.agents', 'mcp.json'), JSON.stringify({ mcpServers: { example: { command: 'node' } } }))
    await waitFor(() => current?.servers?.example?.command === 'node', { timeoutMs: 5000, what: 'new user file' })
  } finally { await root.dispose(); await rm(dir, { recursive: true, force: true }) }
})
