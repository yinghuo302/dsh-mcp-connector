import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, symlink, unlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { createAgentsDocumentStore, MAX_AGENTS_DOCUMENT_BYTES } from '../src/agents-document-store.js'

function memoryFs() {
  const files = new Map()
  const versions = new Map()
  let serial = 0
  return {
    files,
    processPathFromHostPath: path => path,
    async resolve(path) { return { targetKey: path, displayPath: path } },
    async stat(target) { const content = files.get(target.targetKey); return content === undefined ? undefined : { type: 'file', version: versions.get(target.targetKey), size: Buffer.byteLength(content) } },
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
  const store = createAgentsDocumentStore({ get: name => name === 'fs' ? fs : undefined }, { dshHome: '/homes/dsh', agentsHome: '/homes/agents' })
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
})

test('fails closed when the filesystem cannot map host paths', async () => {
  const store = createAgentsDocumentStore({ get: () => ({ processPathFromHostPath: () => undefined, readBytes() {} }) })
  await assert.rejects(store.read('dsh'), /cannot access/)
  const missing = createAgentsDocumentStore({ get: () => undefined })
  await assert.rejects(missing.read('agents'), /unavailable/)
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
