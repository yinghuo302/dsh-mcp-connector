import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { mcpFilePaths, readMcpFile, writeMcpFile } from '../src/file-config.js'
import { publicToolName } from '../src/naming.js'

it('keeps the original server name in a normal public tool name', () => {
  assert.equal(publicToolName('davinci-resolve', 'lut'), 'mcp__davinci-resolve__lut')
})

it('resolves global and workspace configuration paths', () => {
  assert.deepEqual(mcpFilePaths('/work/project', '/home/user'), {
    user: '/home/user/.agents/mcp.json', workspace: '/work/project/.mcp.json',
  })
})

it('reads and validates common MCP JSON without silently accepting invalid files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'connector-config-'))
  const path = join(dir, '.mcp.json')
  try {
    assert.equal(await readMcpFile(path), undefined)
    await writeFile(path, JSON.stringify({ mcpServers: { demo: { type: 'stdio', command: 'node' } } }))
    const parsed = await readMcpFile(path)
    assert.deepEqual({ ...parsed.servers }, { demo: { transport: 'stdio', command: 'node' } })
    await writeFile(path, JSON.stringify({ unrelated: true, mcpServers: { demo: { command: 'node', env: { TOKEN: '${TOKEN}' } } } }))
    assert.equal((await readMcpFile(path)).servers.demo.env.TOKEN, '${env:TOKEN}')
    await writeMcpFile(path, { servers: { next: { command: 'node' } }, openBrowser: false })
    const roundtrip = await readMcpFile(path)
    assert.equal(roundtrip.openBrowser, false)
    assert.deepEqual({ ...roundtrip.servers }, { next: { command: 'node' } })
    await writeFile(path, '{')
    await assert.rejects(readMcpFile(path), /invalid JSON/)
    await writeFile(path, JSON.stringify({ mcpServers: { demo: { type: 'stdio' } } }))
    await assert.rejects(readMcpFile(path), /servers.demo.command/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})
