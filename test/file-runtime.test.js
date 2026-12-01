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
  const restrictions = []
  return { id, session: { header: { cwd } }, restrictions, ctx: { tools: { restrict(filter) {
    restrictions.push(filter); return () => { const i = restrictions.indexOf(filter); if (i >= 0) restrictions.splice(i, 1) }
  } } } }
}

it('loads global and distinct workspace servers, isolates calls, reloads and saves only global config', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'connector-runtime-'))
  const home = join(dir, 'home'), a = join(dir, 'a'), b = join(a, 'nested')
  await Promise.all([mkdir(join(home, '.agents'), { recursive: true }), mkdir(b, { recursive: true })])
  const server = { command: process.execPath, args: [fixture], reconnect: { enabled: false } }
  const user = join(home, '.agents', 'mcp.json')
  await writeFile(user, JSON.stringify({ unrelated: { keep: true }, mcpServers: { global: server } }))
  await writeFile(join(a, '.mcp.json'), JSON.stringify({ mcpServers: { shared: server } }))
  await writeFile(join(b, '.mcp.json'), JSON.stringify({ mcpServers: { shared: server } }))
  const one = agent('a', a), two = agent('b', b)
  const services = { agents: { list: () => [one, two] }, workspaceRegistry: { list: () => [{ path: a }, { path: b }] } }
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
    const projectTools = [...child.tools.keys()].filter(n => n.startsWith('mcp__p') && n.endsWith('__echo'))
    assert.equal(projectTools.length, 2)
    assert.ok(child.tools.has('mcp__global__echo'))
    assert.equal(one.restrictions[0].deny.filter(n => projectTools.includes(n)).length, 1)
    assert.equal(two.restrictions[0].deny.filter(n => projectTools.includes(n)).length, 1)
    const forbidden = one.restrictions[0].deny.find(n => projectTools.includes(n))
    assert.equal((await child.preExecute(forbidden, {}, one)).kind, 'deny')
    const before = child
    // A transient invalid edit retains the last known-good project tools.
    await writeFile(join(a, '.mcp.json'), '{')
    await manager.refresh()
    assert.equal(child, before)
    assert.equal(projectTools.filter(name => child.tools.has(name)).length, 2)
    // Atomic replacement must update tools without an explicit refresh or polling.
    const replacement = join(a, 'replacement.json')
    await writeFile(replacement, JSON.stringify({ mcpServers: {} }))
    await rename(replacement, join(a, '.mcp.json'))
    await waitFor(() => child !== before && child.tools.has('mcp__global__echo')
      && [...child.tools.keys()].filter(n => n.startsWith('mcp__p') && n.endsWith('__echo')).length === 1,
    { timeoutMs: 8000, what: 'workspace watcher reconciliation' })
    const previous = child
    await writeFile(replacement, JSON.stringify({ unrelated: { keep: true }, mcpServers: { global: server, added: server } }))
    await rename(replacement, user)
    await waitFor(() => child !== previous && child.tools.has('mcp__added__echo'), { timeoutMs: 8000, what: 'user watcher reconciliation' })
    const withAdded = child
    await unlink(join(b, '.mcp.json'))
    await waitFor(() => child !== withAdded && child.tools.has('mcp__added__echo')
      && ![...child.tools.keys()].some(n => n.startsWith('mcp__p') && n.endsWith('__echo')),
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
