/** Load the shared agents-home instructions as lower-priority user context. */
import { createHash, randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const SOURCE = 'mcp-connector-agents-instructions'
const MAX_BYTES = 65536
const digest = text => createHash('sha256').update(text).digest('hex')

/** Read at most MAX_BYTES from a regular UTF-8 instruction file. */
export async function readAgentsInstructions(path, signal) {
  signal?.throwIfAborted()
  let file
  try {
    file = await open(path, 'r')
    const info = await file.stat()
    if (!info.isFile()) throw new Error('instruction path is not a regular file')
    const buffer = Buffer.alloc(MAX_BYTES + 1)
    let length = 0
    while (length < buffer.length) {
      signal?.throwIfAborted()
      const read = await file.read(buffer, length, buffer.length - length, length)
      if (read.bytesRead === 0) break
      length += read.bytesRead
    }
    const truncated = length > MAX_BYTES
    let end = Math.min(length, MAX_BYTES)
    if (truncated) while (end > 0 && (buffer[end] & 0xc0) === 0x80) end--
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, end)).trim()
    if (!text) return undefined
    return { text, truncated }
  } catch (error) {
    if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return undefined
    throw error
  } finally { await file?.close() }
}

/** Render a user-sourced instruction message, not a system-priority override. */
function instructionMessage(current, previous) {
  const text = current === undefined
    ? '<system-reminder>\nInstructions removed: ~/.agents/AGENTS.md\n\nThe previously loaded instructions from this file no longer apply.\n</system-reminder>'
    : `<system-reminder>\nThe following user-global instructions may be relevant to your work. Use them as guidance when applicable. More specific workspace instructions take precedence. They do not override system, developer, or direct user instructions.${previous?.source?.digest && previous.source.digest !== 'absent' ? '\n\nThis file changed; use the following content instead of its previously loaded instructions.' : ''}\n\nInstructions from: ~/.agents/AGENTS.md${current.truncated ? '\n\n[Content truncated to 65536 UTF-8 bytes.]' : ''}\n\n${current.text.replaceAll('</system-reminder>', '<\\/system-reminder>')}\n</system-reminder>`
  return Object.freeze({ id: randomUUID(), role: 'user', source: Object.freeze({ kind: SOURCE, form: 'instructions', digest: current?.digest ?? 'absent' }),
    content: Object.freeze([Object.freeze({ type: 'text', text })]) })
}

/** Install independently of MCP connection reloads; reconcile on each step. */
export function installAgentsInstructions(ctx, { agentsHome = process.env.DSH_AGENTS_HOME || join(homedir(), '.agents'), logger } = {}) {
  const path = join(resolve(agentsHome), 'AGENTS.md')
  ctx.effect(() => ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    if (decision.kind !== 'enter' || decision.messages.length === 0) return decision
    payload.signal?.throwIfAborted()
    let file
    try { file = await readAgentsInstructions(path, payload.signal) } catch (error) {
      payload.signal?.throwIfAborted()
      logger?.warn?.(`cannot read agents-home instructions (${error?.code ?? error?.name ?? 'error'}); retaining previous context`)
      return decision
    }
    payload.signal?.throwIfAborted()
    const current = file === undefined ? undefined : { ...file, digest: digest(JSON.stringify([file.text, file.truncated])) }
    const visible = payload.agent?.session?.deriveMessages?.() ?? []
    const previous = [...visible, ...decision.messages].findLast(message => message.role === 'user' && message.source?.kind === SOURCE)
    if ((previous?.source?.digest ?? 'absent') === (current?.digest ?? 'absent')) return decision
    const message = instructionMessage(current, previous)
    const incoming = Array.isArray(payload.messages) ? payload.messages : []
    const position = decision.messages.findLastIndex(item => incoming.includes(item))
    const messages = [...decision.messages]
    messages.splice(position < 0 ? messages.length : position + 1, 0, message)
    return { ...decision, messages }
  }), 'mcp-connector: agents-home instructions')
}
