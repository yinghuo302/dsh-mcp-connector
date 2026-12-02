import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test } from 'node:test'
import { createSkillManager, inspectSkillText, setSkillEnabled } from '../src/skill-manager.js'
import { waitFor } from './helpers/fake-ctx.js'

const skill = (name, extra = '') => `---\nname: ${name}\ndescription: A useful skill\n${extra}---\n# ${name}\nBody\n`

test('toggles only a supported model invocation flag while preserving body and line endings', () => {
  const text = '---\r\nname: test-skill\r\ndescription: Example\r\nuser-invocable: false\r\n---\r\nbody\r\n'
  const disabled = setSkillEnabled(text, false)
  assert.match(disabled, /disable-model-invocation: true\r\n/)
  assert.match(disabled, /user-invocable: false\r\n/)
  assert.ok(disabled.endsWith('---\r\nbody\r\n'))
  assert.equal(inspectSkillText(disabled).enabled, false)
  assert.equal(inspectSkillText(setSkillEnabled(disabled, true)).enabled, true)
  assert.equal(inspectSkillText(skill('x', 'disable-model-invocation: "YES"\n')).enabled, false)
  assert.equal(inspectSkillText('---\nname: block\ndescription: >-\n  A useful\n  skill description\n---\ncontent\n').description, 'A useful skill description')
  assert.throws(() => setSkillEnabled(skill('x', 'disable-model-invocation: *alias\n'), false), /Unsupported/)
  assert.throws(() => setSkillEnabled(skill('x', 'disable-model-invocation: true\ndisable-model-invocation: false\n'), false), /Unsupported/)
})

test('lists both user roots, disambiguates duplicate names, preserves symlinks and rejects stale edits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'skill-manager-'))
  const dshHome = join(dir, 'dsh'), agentsHome = join(dir, 'agents')
  const dsh = join(dshHome, 'skills'), agents = join(agentsHome, 'skills')
  await mkdir(join(dsh, 'directory-name'), { recursive: true }); await mkdir(agents, { recursive: true })
  const file = join(dsh, 'directory-name', 'SKILL.md'), flat = join(agents, 'other.md')
  await writeFile(file, skill('same-name'))
  await writeFile(flat, skill('same-name', 'disable-model-invocation: yes\n'))
  await symlink(file, join(agents, 'linked.md'))
  const manager = createSkillManager({ get: () => undefined }, { dshHome, agentsHome })
  try {
    const initial = (await manager.list()).skills
    assert.equal(initial.length, 3)
    const first = initial.find(s => s.source === 'user-dsh')
    const other = initial.find(s => s.id.endsWith(':other.md'))
    const linked = initial.find(s => s.id.endsWith(':linked.md'))
    assert.equal(first.name, 'same-name'); assert.equal(first.enabled, true)
    assert.equal(other.name, 'same-name'); assert.equal(other.enabled, false)
    assert.equal(linked.target, await (await import('node:fs/promises')).realpath(file))
    await manager.toggle(other.id, true, other.version)
    assert.match(await readFile(flat, 'utf8'), /disable-model-invocation: false/)
    await manager.toggle(linked.id, false, linked.version)
    assert.match(await readFile(file, 'utf8'), /disable-model-invocation: true/)
    assert.match(await readFile(join(agents, 'linked.md'), 'utf8'), /disable-model-invocation: true/)
    await assert.rejects(manager.toggle(first.id, false, first.version), /changed/)
    await assert.rejects(manager.toggle('user-dsh:..%2Foutside', false, first.version), /unavailable/)
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('native DSH filesystem provider observes model-invocation changes', async t => {
  const base = process.env.DSH_NODE_MODULES
  if (!base) return t.skip('DSH_NODE_MODULES not set')
  const { FileSystemSkillProvider } = await import(pathToFileURL(join(base, '@deepseek-ai/dsh-skill-filesystem/lib/index.js')).href)
  const dir = await mkdtemp(join(tmpdir(), 'native-skill-provider-'))
  const dshHome = join(dir, 'dsh'), agentsHome = join(dir, 'agents'), root = join(dshHome, 'skills')
  await mkdir(root, { recursive: true }); await writeFile(join(root, 'demo.md'), skill('demo'))
  const manager = createSkillManager({ get: () => undefined }, { dshHome, agentsHome })
  const ctx = { get: () => undefined, logger: { warn() {} } }
  let changes = 0
  const provider = new FileSystemSkillProvider(ctx, { invalidate() { changes++ }, signal: new AbortController().signal }, { dshHome, agentsHome, watch: true, watchUsePolling: true })
  try {
    let observed = await provider.list({})
    assert.equal(observed.find(s => s.name === 'demo').invocation.modelInvocable, true)
    const [item] = (await manager.list()).skills
    const before = changes
    await manager.toggle(item.id, false, item.version)
    await waitFor(() => changes > before, { timeoutMs: 5000, what: 'native provider invalidation' })
    observed = await provider.list({})
    assert.equal(observed.find(s => s.name === 'demo').invocation.modelInvocable, false)
    assert.equal(observed.find(s => s.name === 'demo').invocation.userInvocable, true)
  } finally { await provider.dispose(); await rm(dir, { recursive: true, force: true }) }
})
