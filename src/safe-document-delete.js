/** Delete a fixed user-selected file through the host's sandboxed shell. */
import { isAbsolute } from 'node:path'
import { lstat, stat } from 'node:fs/promises'

const fingerprint = info => [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(':')

export async function snapshotDocumentPath(path) {
  if (!isAbsolute(path)) throw new Error('Cannot verify a non-absolute AGENTS.md path')
  const [entry, target] = await Promise.all([lstat(path, { bigint: true }), stat(path, { bigint: true })])
  return { entry: fingerprint(entry), target: fingerprint(target) }
}

// The shell only receives this constant program; file paths and digests travel
// via stdin. The process rechecks the resolved target, content, and inode.
const DELETE_PROGRAM = String.raw`
const fs = require('node:fs')
const crypto = require('node:crypto')
const path = require('node:path')
const fingerprint = info => [info.dev, info.ino, info.mode, info.size, info.mtimeNs, info.ctimeNs].join(':')
let fd
try {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (!path.isAbsolute(input.path) || !path.isAbsolute(input.target)) process.exit(20)
  const original = fs.lstatSync(input.path, { bigint: true })
  if ((!original.isFile() && !original.isSymbolicLink()) || fingerprint(original) !== input.entryFingerprint) process.exit(20)
  if (fs.realpathSync(input.path) !== input.target) process.exit(20)
  fd = fs.openSync(input.path, 'r')
  const before = fs.fstatSync(fd, { bigint: true })
  if (!before.isFile() || before.size > BigInt(input.maxBytes) || fingerprint(before) !== input.targetFingerprint) process.exit(20)
  const buffer = Buffer.alloc(input.maxBytes + 1)
  let length = 0
  while (length < buffer.length) {
    const count = fs.readSync(fd, buffer, length, buffer.length - length, length)
    if (count === 0) break
    length += count
  }
  const after = fs.fstatSync(fd, { bigint: true })
  const current = fs.lstatSync(input.path, { bigint: true })
  if (length > input.maxBytes || (original.isFile() && (original.dev !== before.dev || original.ino !== before.ino)) || before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs || original.dev !== current.dev || original.ino !== current.ino || original.mtimeNs !== current.mtimeNs || original.ctimeNs !== current.ctimeNs || fs.realpathSync(input.path) !== input.target || crypto.createHash('sha256').update(buffer.subarray(0, length)).digest('hex') !== input.digest) process.exit(20)
  fs.closeSync(fd); fd = undefined
  fs.unlinkSync(input.path)
} catch (error) {
  if (error && (error.code === 'EACCES' || error.code === 'EPERM' || error.code === 'EROFS')) { console.error('Permission denied'); process.exitCode = 21 }
  else if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) process.exitCode = 20
  else process.exitCode = 22
} finally { if (fd !== undefined) try { fs.closeSync(fd) } catch {} }
`

const quoteBash = value => `'${value.replaceAll("'", "'\\''")}'`
const quotePowerShell = value => `'${value.replaceAll("'", "''")}'`

// The executor has no public shell-dialect query. Recognize the shipped
// executors; use the platform default only for an unknown implementation.
export function deletionCommand(shell, executable, platform = process.platform) {
  const name = shell.constructor?.name ?? ''
  const powershell = /pwsh|powershell/i.test(name) || (!/bash/i.test(name) && platform === 'win32')
  const quote = powershell ? quotePowerShell : quoteBash
  return `${powershell ? '& ' : ''}${quote(executable)} -e ${quote(DELETE_PROGRAM)}`
}

export async function deleteGuardedDocument(ctx, fs, { path, target, digest, maxBytes, snapshot }) {
  const shell = ctx.get('shell'), policyService = ctx.get('sandboxPolicy')
  if (!shell || typeof shell.resolve !== 'function' || typeof shell.execute !== 'function' || typeof policyService?.resolve !== 'function') throw new Error('The sandboxed shell service is unavailable; deletion is not supported')
  // Global settings are a user action without a session; DSH specifies the
  // deployment policy as the fallback for these agentless operations.
  const policy = policyService.resolve()
  const mappedPath = fs.processPathFromHostPath(path)
  const mappedNode = fs.processPathFromHostPath(process.execPath)
  const targetPath = fs.processPath(target)
  if (![mappedPath, mappedNode, targetPath].every(value => typeof value === 'string' && isAbsolute(value))) throw new Error('Cannot verify the local file or executable path')
  const spec = shell.resolve({
    command: deletionCommand(shell, mappedNode),
    stdin: JSON.stringify({ path: mappedPath, target: targetPath, digest, maxBytes, entryFingerprint: snapshot.entry, targetFingerprint: snapshot.target }),
    timeoutMs: 10000, onExpiry: 'kill', env: { ELECTRON_RUN_AS_NODE: '1' },
  })
  if (!spec.sandboxPolicy || spec.sandboxPolicy.mode !== policy.mode || spec.sandboxPolicy.workspaceRoot !== policy.workspaceRoot) throw new Error('Deletion requires a shell with the host sandbox policy')
  const execution = await shell.execute(spec)
  const result = await execution.result()
  if (result.sandbox?.denied) throw new Error('Deletion was denied by the host sandbox or filesystem permissions')
  if (result.exitCode === 0 && !result.timedOut && !result.aborted) return
  if (result.exitCode === 20 && !result.timedOut && !result.aborted) throw new Error('AGENTS.md changed or its target was replaced; reload before deleting')
  if (result.exitCode === 21) throw new Error('Deletion was denied by the host sandbox or filesystem permissions')
  throw new Error('Could not delete AGENTS.md using the host sandbox')
}
