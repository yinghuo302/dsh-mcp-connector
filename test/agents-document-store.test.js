import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, symlink, unlink, lstat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { createAgentsDocumentStore, MAX_AGENTS_DOCUMENT_BYTES } from '../src/agents-document-store.js'
import { deletionCommand } from '../src/safe-document-delete.js'

function memoryFs() {
  const files = new Map()
  const versions = new Map()
  let serial = 0
  return {
    files,
    processPathFromHostPath: path => path,
    processPath: target => target.targetKey,
    async resolve(path) { return { targetKey: path, displayPath: path } },
    async stat(target) { const content = files.get(target.targetKey); return content === undefined ? undefined : { type: 'file', version: versions.get(target.targetKey), size: Buffer.byteLength(content) } },
    async lstat(path) { const content = files.get(path); return content === undefined ? undefined : { type: 'file', version: versions.get(path), size: Buffer.byteLength(content) } },
    async readBytes(target, _signal, maxBytes) { const bytes = Buffer.from(files.get(target.targetKey)); if (bytes.length > maxBytes) throw Error('too large'); return bytes },
    async writeText(target, content, expected) {
      const current = versions.get(target.targetKey)
      if (expected.kind === 'createIfAbsent' ? current !== undefined : current !== expected.version) throw Error('FS_STALE_VERSION')
      const version = `v${++serial}`
      files.set(target.targetKey, content); versions.set(target.targetKey, version)
      return { version, after: content }
    },
  }
}

test('reads, creates, edits and detects concurrent changes for both fixed paths', async () => {
  const fs = memoryFs()
  const shell = { resolve: request => ({ ...request, sandboxPolicy: { mode: 'workspace-write', workspaceRoot: '/homes' } }),
    async execute(spec) { const input = JSON.parse(spec.stdin); assert.equal(input.path, '/homes/dsh/AGENTS.md'); fs.files.delete(input.path); return { async result() { return { exitCode: 0, sandbox: { denied: false } } } } } }
  const policy = { resolve: () => ({ mode: 'workspace-write', workspaceRoot: '/homes' }) }
  const store = createAgentsDocumentStore({ get: name => name === 'fs' ? fs : name === 'shell' ? shell : name === 'sandboxPolicy' ? policy : undefined }, { dshHome: '/homes/dsh', agentsHome: '/homes/agents', snapshotPath: async () => ({ entry: 'e', target: 't' }) })
  const [dsh, agents] = await Promise.all([store.read('dsh'), store.read('agents')])
  assert.equal(dsh.path, '/homes/dsh/AGENTS.md'); assert.equal(agents.path, '/homes/agents/AGENTS.md')
  assert.equal(dsh.exists, false); assert.equal(agents.version, null)
  const first = await store.save('dsh', 'hello\n', dsh.version, dsh.identity)
  assert.equal(first.exists, true); assert.equal(first.content, 'hello\n')
  await store.save('agents', '\ufeffdifferent', agents.version, agents.identity)
  assert.equal((await store.read('agents')).content, '\ufeffdifferent')
  const update = await store.save('dsh', 'updated', first.version, first.identity)
  assert.equal(update.content, 'updated')
  await assert.rejects(store.save('dsh', 'overwrite', first.version, first.identity), /STALE/)
  await assert.rejects(store.save('dsh', 'overwrite', null, first.identity), /STALE/)
  await assert.rejects(store.save('dsh', 'overwrite', update.version, '0'.repeat(64)), /target changed/)
  await assert.rejects(store.read('../secret'), /Unknown/)
  await assert.rejects(store.save('../secret', 'x', null, first.identity), /Unknown/)
  await assert.rejects(store.save('dsh', 'x'.repeat(MAX_AGENTS_DOCUMENT_BYTES + 1), update.version, update.identity), /256 KiB/)
  assert.equal((await store.read('dsh')).content, 'updated')
  const empty = await store.save('dsh', '', update.version, update.identity)
  assert.equal(empty.exists, true)
  assert.equal((await store.read('dsh')).content, '')
  await assert.rejects(store.remove('dsh', update.version, update.identity, update.pathVersion), /changed/)
  await assert.rejects(store.remove('dsh', empty.version, empty.identity, 'stale'), /changed/)
  const removed = await store.remove('dsh', empty.version, empty.identity, empty.pathVersion)
  assert.equal(removed.exists, false)
  assert.equal(fs.files.has('/homes/dsh/AGENTS.md'), false)
})

test('fails closed when the filesystem cannot map host paths', async () => {
  const store = createAgentsDocumentStore({ get: () => ({ processPathFromHostPath: () => undefined, readBytes() {} }) })
  await assert.rejects(store.read('dsh'), /cannot access/)
  const missing = createAgentsDocumentStore({ get: () => undefined })
  await assert.rejects(missing.read('agents'), /unavailable/)
})

test('refuses deletion when the shell is not sandbox-enforced', async () => {
  const fs = memoryFs()
  const shell = { resolve: request => request, async execute() { throw Error('must not run') } }
  const policy = { resolve: () => ({ mode: 'workspace-write', workspaceRoot: '/homes' }) }
  const store = createAgentsDocumentStore({ get: name => name === 'fs' ? fs : name === 'shell' ? shell : name === 'sandboxPolicy' ? policy : undefined }, { dshHome: '/homes/dsh', agentsHome: '/homes/agents', snapshotPath: async () => ({ entry: 'e', target: 't' }) })
  const missing = await store.read('dsh')
  const item = await store.save('dsh', 'keep', missing.version, missing.identity)
  await assert.rejects(store.remove('dsh', item.version, item.identity, item.pathVersion), /sandbox policy/)
  assert.equal((await store.read('dsh')).content, 'keep')
})

test('uses the shipped shell dialect rather than the platform alone', () => {
  class SandboxBashExecutor {}
  class SandboxPwshExecutor {}
  assert.match(deletionCommand(new SandboxBashExecutor(), "C:/Program Files/node's.exe", 'win32'), /^'C:\/Program Files\/node'\\''s\.exe' -e /)
  assert.match(deletionCommand(new SandboxPwshExecutor(), "C:/Program Files/node's.exe", 'win32'), /^& 'C:\/Program Files\/node''s\.exe' -e /)
})

test('real DSH filesystem rejects stale edits and retargeted symlinks', async t => {
  const base = process.env.DSH_NODE_MODULES
  if (!base) return t.skip('DSH_NODE_MODULES not set')
  const load = path => import(pathToFileURL(join(base, '@deepseek-ai', path, 'lib/index.js')).href)
  const [{ Context }, { LocalFileSystem }] = await Promise.all([load('cordis'), load('dsh-fs-local')])
  const dir = await mkdtemp(join(tmpdir(), 'agents-editor-')), dshHome = join(dir, 'dsh'), agentsHome = join(dir, 'agents')
  await mkdir(dshHome); await mkdir(agentsHome)
  const path = join(dshHome, 'AGENTS.md'), a = join(dir, 'target-a'), b = join(dir, 'target-b')
  await writeFile(a, 'A original\n'); await writeFile(b, 'B original\n'); await symlink(a, path)
  const ctx = new Context(), fsFiber = await ctx.plugin(LocalFileSystem, { cwd: dir, diffBasisMaxBytes: 1048576 })
  let store
  const editorFiber = await ctx.plugin({ name: 'agents-editor-test', inject: ['fs'], apply(inner) { store = createAgentsDocumentStore(inner, { dshHome, agentsHome }) } })
  try {
    const first = await store.read('dsh')
    assert.equal(first.content, 'A original\n')
    await writeFile(a, 'changed externally\n')
    await assert.rejects(store.save('dsh', 'do not overwrite', first.version, first.identity), /changed|stale/i)
    assert.equal(await readFile(a, 'utf8'), 'changed externally\n')
    const second = await store.read('dsh')
    await unlink(path); await symlink(b, path)
    await assert.rejects(store.save('dsh', 'wrong target', second.version, second.identity), /target changed/)
    assert.equal(await readFile(b, 'utf8'), 'B original\n')
    const fresh = await store.read('dsh')
    const saved = await store.save('dsh', 'B updated\n', fresh.version, fresh.identity)
    assert.equal(saved.content, 'B updated\n'); assert.equal(await readFile(b, 'utf8'), 'B updated\n')
    const absent = await store.read('agents')
    await store.save('agents', '# New instructions\n', absent.version, absent.identity)
    assert.equal(await readFile(join(agentsHome, 'AGENTS.md'), 'utf8'), '# New instructions\n')
    const missingHome = join(dir, 'new-home', 'nested')
    const missingStore = createAgentsDocumentStore({ get: name => name === 'fs' ? ctx.get('fs') : undefined }, { dshHome: missingHome, agentsHome })
    const missing = await missingStore.read('dsh')
    await missingStore.save('dsh', 'Created\n', missing.version, missing.identity)
    assert.equal(await readFile(join(missingHome, 'AGENTS.md'), 'utf8'), 'Created\n')
  } finally { await editorFiber.dispose(); await fsFiber.dispose(); await rm(dir, { recursive: true, force: true }) }
})

test('real sandboxed shell deletes only confirmed files and preserves symlink targets', async t => {
  const base = process.env.DSH_NODE_MODULES
  if (!base) return t.skip('DSH_NODE_MODULES not set')
  const load = path => import(pathToFileURL(join(base, '@deepseek-ai', path, 'lib/index.js')).href)
  const [{ Context }, { LocalFileSystem }, { LocalSubprocessRuntime }, { LocalSandboxProvider }, { SandboxBashExecutor }] = await Promise.all([
    load('cordis'), load('dsh-fs-local'), load('dsh-subprocess-local'), load('dsh-sandbox-local'), load('dsh-bash-sandbox'),
  ])
  const dir = await mkdtemp(join(tmpdir(), "agents-delete-' ")), dshHome = join(dir, 'dsh'), agentsHome = join(dir, 'agents')
  await mkdir(dshHome); await mkdir(agentsHome)
  const dshPath = join(dshHome, 'AGENTS.md'), agentsPath = join(agentsHome, 'AGENTS.md'), target = join(dir, 'linked-target')
  await writeFile(dshPath, ''); await writeFile(target, 'keep target\n'); await symlink(target, agentsPath)
  const ctx = new Context()
  let mode = 'workspace-write'
  ctx.provide('sandboxPolicy', { defaultMode: 'workspace-write', resolve: () => ({ mode, workspaceRoot: dir }) })
  const fsFiber = await ctx.plugin(LocalFileSystem, { cwd: dir, diffBasisMaxBytes: 1048576 })
  const subFiber = await ctx.plugin(LocalSubprocessRuntime)
  const sandboxFiber = await ctx.plugin(LocalSandboxProvider, {})
  const shellFiber = await ctx.plugin(SandboxBashExecutor, { cwd: dir })
  let store, changeBeforeSpawn = null
  const editorFiber = await ctx.plugin({ name: 'agents-delete-test', inject: ['fs', 'shell'], apply(inner) {
    const realShell = inner.get('shell')
    const shell = { resolve: request => realShell.resolve(request), async execute(spec) {
      if (changeBeforeSpawn === 'replace') { changeBeforeSpawn = null; await unlink(dshPath); await writeFile(dshPath, '') }
      else if (changeBeforeSpawn === 'content') { changeBeforeSpawn = null; await writeFile(dshPath, 'changed during delete\n') }
      return realShell.execute(spec)
    } }
    store = createAgentsDocumentStore({ get: key => key === 'shell' ? shell : inner.get(key) }, { dshHome, agentsHome })
  } })
  try {
    const empty = await store.read('dsh')
    assert.equal(empty.exists, true); assert.equal(empty.content, '')
    mode = 'read-only'
    await assert.rejects(store.remove('dsh', empty.version, empty.identity, empty.pathVersion), /denied|sandbox/i)
    assert.equal((await store.read('dsh')).exists, true)
    mode = 'workspace-write'
    changeBeforeSpawn = 'replace'
    await assert.rejects(store.remove('dsh', empty.version, empty.identity, empty.pathVersion), /changed|replaced/)
    assert.equal(await readFile(dshPath, 'utf8'), '')
    const replacement = await store.read('dsh')
    changeBeforeSpawn = 'content'
    await assert.rejects(store.remove('dsh', replacement.version, replacement.identity, replacement.pathVersion), /changed|replaced/)
    assert.equal(await readFile(dshPath, 'utf8'), 'changed during delete\n')
    const freshDsh = await store.read('dsh')
    const deleted = await store.remove('dsh', freshDsh.version, freshDsh.identity, freshDsh.pathVersion)
    assert.equal(deleted.exists, false)
    await assert.rejects(lstat(dshPath), { code: 'ENOENT' })
    const link = await store.read('agents')
    await unlink(agentsPath); await symlink(target, agentsPath)
    await assert.rejects(store.remove('agents', link.version, link.identity, link.pathVersion), /changed|replaced/)
    assert.equal(await readFile(target, 'utf8'), 'keep target\n')
    const freshLink = await store.read('agents')
    const removedLink = await store.remove('agents', freshLink.version, freshLink.identity, freshLink.pathVersion)
    assert.equal(removedLink.exists, false)
    await assert.rejects(lstat(agentsPath), { code: 'ENOENT' })
    assert.equal(await readFile(target, 'utf8'), 'keep target\n')
    await store.save('agents', 'new file\n', removedLink.version, removedLink.identity)
    assert.equal(await readFile(agentsPath, 'utf8'), 'new file\n')
    assert.equal((await lstat(agentsPath)).isSymbolicLink(), false)
    assert.equal(await readFile(target, 'utf8'), 'keep target\n')
  } finally {
    await editorFiber.dispose(); await shellFiber.dispose(); await sandboxFiber.dispose(); await subFiber.dispose(); await fsFiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
