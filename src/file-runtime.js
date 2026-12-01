/** Reconcile file-backed configuration through a disposable Cordis child fiber. */
import { createHash } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { mcpFilePaths, readMcpFile, writeMcpFile } from './file-config.js'
import { normalizeConfig } from './config.js'

const inside = (root, directory) => {
  const rel = relative(root, directory)
  return rel === '' || (!rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) && rel !== '..' && !isAbsolute(rel))
}

async function projectRoot(directory, registered) {
  const path = resolve(directory)
  const owner = registered.filter(root => inside(root, path)).sort((a, b) => b.length - a.length)[0]
  if (owner) return owner
  let current = path
  for (;;) {
    try { await stat(join(current, '.git')); return current } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error }
    const parent = dirname(current)
    if (parent === current) return path
    current = parent
  }
}

/** Start a coordinator. `mount` installs the existing connector in a child fiber. */
export async function installFileRuntime(ctx, legacyConfig, mount, { home, intervalMs = 2000, cwd = process.cwd() } = {}) {
  const logService = ctx.logger
  const logger = typeof logService === 'function' ? logService('mcp-connector') : logService
  const userPath = mcpFilePaths(undefined, home).user
  let fiber, fingerprint, stopped = false, timer, pending = Promise.resolve(), writes = Promise.resolve()
  const store = {
    get config() { return globalConfig },
    async save(config) {
      const write = writes.catch(() => {}).then(() => writeMcpFile(userPath, config))
      writes = write
      await write
      globalConfig = config
      schedule()
    },
  }
  let globalConfig = legacyConfig ?? {}

  async function collect() {
    const user = await readMcpFile(userPath)
    const global = user ?? legacyConfig ?? {}
    normalizeConfig(global)
    const registered = (ctx.get('workspaceRegistry')?.list?.() ?? []).map(w => w.path).filter(p => typeof p === 'string' && isAbsolute(p)).map(p => resolve(p))
    const directories = [cwd, ...registered, ...(ctx.get('agents')?.list?.() ?? []).map(a => a.session?.header?.cwd)].filter(p => typeof p === 'string' && isAbsolute(p))
    const roots = [...new Set(await Promise.all(directories.map(path => projectRoot(path, registered))))].sort()
    const combined = { ...global, servers: { ...(global.servers ?? {}) } }
    const projectNames = Object.create(null)
    for (const root of roots) {
      const path = mcpFilePaths(root, home).workspace
      let project
      try { project = await readMcpFile(path) } catch (error) { logger?.warn?.(`cannot load workspace MCP config: ${error.message}`); continue }
      if (!project) continue
      for (const [name, settings] of Object.entries(project.servers)) {
        const prefix = `p${createHash('sha256').update(root).digest('hex').slice(0, 10)}_`
        const suffix = `_${createHash('sha256').update(name).digest('hex').slice(0, 6)}`
        const effective = `${prefix}${name.slice(0, 32 - prefix.length - suffix.length)}${suffix}`
        if (Object.hasOwn(combined.servers, effective)) throw new Error(`MCP server name collision: ${effective}`)
        const entry = { ...settings, scope: { mode: 'workspaces', paths: [root] } }
        if ((entry.transport === 'stdio' || entry.command !== undefined) && entry.cwd !== undefined && !isAbsolute(entry.cwd) && !entry.cwd.includes('${')) entry.cwd = resolve(root, entry.cwd)
        if ((entry.transport === 'stdio' || entry.command !== undefined) && entry.cwd === undefined) entry.cwd = root
        combined.servers[effective] = entry
        projectNames[effective] = root
      }
    }
    normalizeConfig(combined)
    return { global, combined, projectNames, projectRoots: roots }
  }
  async function reconcile() {
    if (stopped) return
    const next = await collect()
    const key = JSON.stringify([next.global, next.combined, next.projectNames, next.projectRoots])
    globalConfig = next.global
    if (key === fingerprint) return
    if (fiber) { await fiber.dispose(); fiber = undefined }
    if (stopped) return
    fiber = await ctx.plugin({ name: 'mcp-connector-file-runtime', apply: inner => mount(inner, next.combined, { store, projectNames: next.projectNames, projectRoots: next.projectRoots }) })
    fingerprint = key
  }
  function schedule() {
    pending = pending.catch(() => {}).then(reconcile).catch(error => logger?.warn?.(`MCP configuration reload failed: ${error.message}`))
    return pending
  }
  await reconcile()
  timer = setInterval(schedule, intervalMs)
  timer.unref?.()
  ctx.effect(() => async () => { stopped = true; clearInterval(timer); await pending; await fiber?.dispose() }, 'mcp-connector: file configuration')
  return { refresh: schedule, store }
}

export { inside as isWithinWorkspace }
