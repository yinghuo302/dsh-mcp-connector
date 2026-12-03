/** Fixed-target, version-guarded editor for the two user AGENTS.md files. */
import { createHash } from 'node:crypto'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { deleteGuardedDocument, snapshotDocumentPath } from './safe-document-delete.js'

export const MAX_AGENTS_DOCUMENT_BYTES = 256 * 1024
const identity = target => createHash('sha256').update(String(target.targetKey)).digest('hex')

export function createAgentsDocumentStore(ctx, {
  dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'),
  agentsHome = process.env.DSH_AGENTS_HOME || join(homedir(), '.agents'),
  snapshotPath = snapshotDocumentPath,
} = {}) {
  const paths = Object.freeze({ dsh: join(resolve(dshHome), 'AGENTS.md'), agents: join(resolve(agentsHome), 'AGENTS.md') })
  const fileSystem = () => {
    const fs = ctx.get('fs')
    if (!fs || typeof fs.processPathFromHostPath !== 'function' || typeof fs.readBytes !== 'function') throw new Error('The host filesystem service is unavailable')
    return fs
  }
  async function targetFor(id) {
    if (!Object.hasOwn(paths, id)) throw new Error('Unknown AGENTS.md source')
    const fs = fileSystem(), path = paths[id], mapped = fs.processPathFromHostPath(path)
    if (mapped === undefined) throw new Error('The host filesystem cannot access this file')
    const target = await fs.resolve(mapped)
    return { fs, path, mapped, target, identity: identity(target) }
  }
  async function read(id) {
    const { fs, path, mapped, target, identity: targetIdentity } = await targetFor(id)
    const pathInfo = typeof fs.lstat === 'function' ? await fs.lstat(mapped) : undefined
    const before = await fs.stat(target)
    if (!before) return { id, path, exists: false, content: '', version: null, identity: targetIdentity, pathVersion: pathInfo?.version ?? null }
    if (before.type !== 'file') throw new Error('AGENTS.md is not a regular file')
    if (before.size !== undefined && before.size > MAX_AGENTS_DOCUMENT_BYTES) throw new Error('AGENTS.md exceeds the 256 KiB editor limit')
    const bytes = await fs.readBytes(target, undefined, MAX_AGENTS_DOCUMENT_BYTES)
    const after = await fs.stat(target)
    const pathAfter = typeof fs.lstat === 'function' ? await fs.lstat(mapped) : undefined
    const resolvedAfter = await fs.resolve(mapped)
    if (!after || after.version !== before.version || identity(resolvedAfter) !== targetIdentity || pathAfter?.version !== pathInfo?.version) throw new Error('AGENTS.md changed while being read; try again')
    const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (content.includes('\0')) throw new Error('AGENTS.md is not a text file')
    return { id, path, exists: true, content, version: before.version, identity: targetIdentity, pathVersion: pathInfo?.version ?? null }
  }
  async function save(id, content, version, expectedIdentity) {
    if (typeof content !== 'string' || content.includes('\0') || (typeof content.isWellFormed === 'function' && !content.isWellFormed()) || Buffer.byteLength(content, 'utf8') > MAX_AGENTS_DOCUMENT_BYTES) throw new Error('Expected UTF-8 text no larger than 256 KiB')
    if (!(version === null || typeof version === 'string' && version.length > 0 && version.length <= 1000) || !/^[a-f0-9]{64}$/.test(expectedIdentity ?? '')) throw new Error('A current file version and identity are required')
    const { fs, path, mapped, target, identity: targetIdentity } = await targetFor(id)
    if (targetIdentity !== expectedIdentity) throw new Error('AGENTS.md target changed; reload before saving')
    const expected = version === null ? { kind: 'createIfAbsent' } : { kind: 'replaceIfVersion', version }
    const result = await fs.writeText(target, content, expected)
    const pathInfo = typeof fs.lstat === 'function' ? await fs.lstat(mapped) : undefined
    return { id, path, exists: true, content: result.after, version: result.version, identity: targetIdentity, pathVersion: pathInfo?.version ?? null }
  }
  async function remove(id, version, expectedIdentity, expectedPathVersion) {
    if (typeof version !== 'string' || version.length === 0 || version.length > 1000
      || !/^[a-f0-9]{64}$/.test(expectedIdentity ?? '') || typeof expectedPathVersion !== 'string' || expectedPathVersion.length === 0 || expectedPathVersion.length > 1000) {
      throw new Error('A current file version, path version and identity are required')
    }
    const current = await read(id)
    if (!current.exists || current.version !== version || current.identity !== expectedIdentity || current.pathVersion !== expectedPathVersion) {
      throw new Error('AGENTS.md changed or its target was replaced; reload before deleting')
    }
    const { fs, path, mapped, target, identity: targetIdentity } = await targetFor(id)
    if (typeof fs.lstat !== 'function' || typeof fs.processPath !== 'function') throw new Error('This filesystem cannot safely delete AGENTS.md')
    const snapshot = await snapshotPath(path)
    const [targetInfo, pathInfo] = await Promise.all([fs.stat(target), fs.lstat(mapped)])
    if (targetIdentity !== expectedIdentity || targetInfo?.version !== version || pathInfo?.version !== expectedPathVersion) throw new Error('AGENTS.md changed or its target was replaced; reload before deleting')
    const digest = createHash('sha256').update(current.content, 'utf8').digest('hex')
    await deleteGuardedDocument(ctx, fs, { path, target, digest, maxBytes: MAX_AGENTS_DOCUMENT_BYTES, snapshot })
    return read(id)
  }
  return { read, save, remove }
}
