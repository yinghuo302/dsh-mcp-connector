/** Manage user filesystem skills without replacing the host skill provider. */
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { open, readFile, readdir, realpath, rename, stat, unlink } from 'node:fs/promises'

const MAX_BYTES = 2 * 1024 * 1024
const digest = text => createHash('sha256').update(text).digest('hex')
const absent = error => error?.code === 'ENOENT' || error?.code === 'ENOTDIR'
// Serialize panel writes across connector reloads within this process.
let pendingWrites = Promise.resolve()

/** Parse only the frontmatter elements needed for a safe, surgical toggle. */
export function inspectSkillText(text) {
  const start = /^(---\r?\n)/.exec(text)
  if (!start) return { error: 'Missing YAML frontmatter' }
  const closing = /^---\r?$/gm
  closing.lastIndex = start[0].length
  const end = closing.exec(text)
  if (!end) return { error: 'Unclosed YAML frontmatter' }
  const front = text.slice(start[0].length, end.index)
  const lines = front.split(/\r?\n/)
  const fields = new Map()
  let unsafe = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (!line || /^\s|^#/.test(line)) continue
    if (/^(?:\{|\[|\?|<<\s*:)/.test(line)) { unsafe = true; continue }
    const match = /^(?:([\w-]+)|'([^']+)'|"([^"]+)")\s*:\s*(.*?)\s*$/.exec(line)
    if (!match) { unsafe = true; continue }
    const key = match[1] ?? match[2] ?? match[3]
    if (key === '<<' || fields.has(key)) unsafe = true
    fields.set(key, { line: i, raw: match[4] })
    if (/^(?:[&*]|[|>])/.test(match[4]) && key === 'disable-model-invocation') unsafe = true
  }
  const value = key => {
    const raw = fields.get(key)?.raw
    if (raw === undefined) return undefined
    const clean = raw.replace(/\s+#.*$/, '').trim()
    if (/^[|>][+-]?$/.test(clean)) {
      const block = []
      for (let i = fields.get(key).line + 1; i < lines.length; i++) {
        if (lines[i] !== '' && !/^\s/.test(lines[i])) break
        block.push(lines[i].trim())
      }
      return block.join(clean.startsWith('>') ? ' ' : '\n').trim() || undefined
    }
    if (clean.startsWith('"')) { try { return JSON.parse(clean) } catch { return undefined } }
    if (clean.startsWith("'") && clean.endsWith("'")) return clean.slice(1, -1).replaceAll("''", "'")
    if (/^[|>{[&*]/.test(clean)) return undefined
    return clean
  }
  const flag = value('disable-model-invocation')
  const truthy = ['true', 'yes', 'on', '1'], falsy = ['false', 'no', 'off', '0']
  if (fields.has('disable-model-invocation') && (typeof flag !== 'string' || ![...truthy, ...falsy].includes(flag.toLowerCase()))) unsafe = true
  return {
    name: value('name'), description: value('description'), hasDescription: fields.has('description'),
    enabled: flag === undefined ? true : !truthy.includes(String(flag).toLowerCase()),
    editable: !unsafe,
    error: unsafe ? 'Unsupported or ambiguous YAML frontmatter; edit this file manually' : undefined,
    front, start: start[0].length, end: end.index,
    flagLine: fields.get('disable-model-invocation')?.line,
  }
}

/** Change only the model-invocation flag, retaining all other bytes. */
export function setSkillEnabled(text, enabled) {
  const parsed = inspectSkillText(text)
  if (parsed.error || !parsed.editable) throw new Error(parsed.error ?? 'Skill cannot be edited')
  if (parsed.enabled === enabled) return text
  const newline = text.startsWith('---\r\n') ? '\r\n' : '\n'
  const lines = parsed.front.split(/\r?\n/)
  if (lines.at(-1) === '') lines.pop()
  if (parsed.flagLine !== undefined) lines[parsed.flagLine] = `disable-model-invocation: ${!enabled}`
  else lines.push(`disable-model-invocation: ${!enabled}`)
  return text.slice(0, parsed.start) + lines.join(newline) + newline + text.slice(parsed.end)
}

export function createSkillManager(ctx, { dshHome = process.env.DSH_HOME || join(homedir(), '.dsh'), agentsHome = process.env.DSH_AGENTS_HOME || join(homedir(), '.agents') } = {}) {
  const roots = [
    { source: 'user-dsh', path: join(resolve(dshHome), 'skills') },
    { source: 'user-agents', path: join(resolve(agentsHome), 'skills') },
  ]
  async function list() {
    const results = []
    let summaries = []
    try { summaries = (await ctx.get('skills')?.snapshot?.({ signal: AbortSignal.timeout(2000) }))?.skills ?? [] } catch { /* Files remain manageable without a live registry. */ }
    const byPath = new Map(summaries.filter(s => s.path).map(s => [resolve(s.path), s]))
    for (const root of roots) {
      let entries
      try { entries = await readdir(root.path, { withFileTypes: true }) } catch (error) { if (absent(error)) continue; throw error }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (root.source === 'user-dsh' && entry.name === '.system') continue
        const entryPath = join(root.path, entry.name)
        try {
          const type = await stat(entryPath)
          const path = type.isDirectory() ? join(entryPath, 'SKILL.md') : type.isFile() && entry.name.endsWith('.md') ? entryPath : undefined
          if (!path) continue
          const target = await realpath(path)
          const info = await stat(target)
          if (!info.isFile()) continue
          if (info.size > MAX_BYTES) throw new Error('Skill file exceeds the 2 MiB limit')
          const text = await readFile(target, 'utf8')
          const parsed = inspectSkillText(text)
          const native = byPath.get(resolve(target))
          const id = `${root.source}:${encodeURIComponent(entry.name)}`
          const name = native?.name ?? parsed.name
          const description = native?.description ?? parsed.description
          const valid = typeof name === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && typeof description === 'string' && description.length > 0
          results.push({ id, source: root.source, name: name ?? entry.name.replace(/\.md$/, ''),
            description: description ?? '', path, target, enabled: parsed.enabled ?? false,
            editable: parsed.editable === true && valid,
            error: parsed.error ?? (valid ? undefined : 'Invalid or unsupported skill name/description in YAML frontmatter'),
            version: digest(text), kind: type.isDirectory() ? 'directory' : 'file' })
        } catch (error) { if (!absent(error)) results.push({ id: `${root.source}:${encodeURIComponent(entry.name)}`, source: root.source, name: entry.name, enabled: false, editable: false, error: error.message }) }
      }
    }
    return { skills: results, roots }
  }
  async function toggle(id, enabled, version) {
    if (typeof id !== 'string' || typeof enabled !== 'boolean' || !/^[0-9a-f]{64}$/.test(version ?? '')) throw new Error('Expected a skill id, boolean enabled, and current version')
    const task = pendingWrites.catch(() => {}).then(async () => {
      const item = (await list()).skills.find(s => s.id === id)
      if (!item || !item.editable) throw new Error(item?.error ?? 'Skill is unavailable or read-only')
      if (item.version !== version) throw new Error('Skill changed since it was listed; reload and try again')
      const current = await readFile(item.target, 'utf8')
      if (digest(current) !== version || await realpath(item.path) !== item.target) throw new Error('Skill changed since it was listed; reload and try again')
      const next = setSkillEnabled(current, enabled)
      if (next === current) return item
      const info = await stat(item.target)
      const temp = join(dirname(item.target), `.dsh-skill-${randomUUID()}.tmp`)
      let file
      try {
        file = await open(temp, 'wx', info.mode & 0o777)
        await file.writeFile(next, 'utf8')
        await file.close(); file = undefined
        if (digest(await readFile(item.target, 'utf8')) !== version || await realpath(item.path) !== item.target) throw new Error('Skill changed during the update; reload and try again')
        await rename(temp, item.target)
      } finally {
        await file?.close()
        await unlink(temp).catch(error => { if (!absent(error)) throw error })
      }
      return { ...item, enabled, version: digest(next) }
    })
    pendingWrites = task
    return task
  }
  return { list, toggle }
}
