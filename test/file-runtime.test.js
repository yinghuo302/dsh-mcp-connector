import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { it } from 'node:test'
import { installFileRuntime } from '../src/file-runtime.js'
import { mountConnector } from '../index.js'
import { createFakeContext } from './helpers/fake-ctx.js'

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
    await writeFile(join(a, '.mcp.json'), JSON.stringify({ mcpServers: {} }))
    await manager.refresh()
    assert.notEqual(child, before)
    assert.equal([...child.tools.keys()].filter(n => n.startsWith('mcp__p') && n.endsWith('__echo')).length, 1)
    await manager.store.save({ servers: { global: { ...server, enabled: false } } })
    await manager.refresh()
    const saved = JSON.parse(await readFile(user, 'utf8'))
    assert.deepEqual(saved.unrelated, { keep: true })
    assert.deepEqual(Object.keys(saved.mcpServers), ['global'])
    assert.equal(saved.mcpServers.global.enabled, false)
  } finally { await root.dispose(); await rm(dir, { recursive: true, force: true }) }
})
