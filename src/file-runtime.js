/** Reconcile file-backed configuration through a disposable Cordis child fiber. */
import { createHash } from 'node:crypto'
import { watch } from 'node:fs'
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
  let fiber, fingerprint, stopped = false, timer, debounce, pending = Promise.resolve(), writes = Promise.resolve()
  let running = false, requested = false, initializing = true
  const watchers = new Map()
  const projectCache = new Map()
  const projectErrors = new Map()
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

  // Watch parent directories instead of the files: editors commonly replace a
  // file with rename, and either file (or ~/.agents) may not exist yet. Polling
  // remains a fallback for unsupported filesystems and new workspace records.
  async function syncWatchers(roots) {
    const desired = new Map()
    const add = (dir, name) => {
      const names = desired.get(dir) ?? new Set()
      names.add(name)
      desired.set(dir, names)
    }
    add(dirname(dirname(userPath)), '.agents')
    add(dirname(userPath), 'mcp.json')
    for (const root of roots) add(root, '.mcp.json')
    for (const [dir, item] of watchers) {
      if (!desired.has(dir)) { item.watcher.close(); watchers.delete(dir) }
    }
    for (const [dir, names] of desired) {
      let info
      try { info = await stat(dir) } catch { info = undefined }
      const old = watchers.get(dir)
      if (old && (!info || old.dev !== info.dev || old.ino !== info.ino)) {
        old.watcher.close()
        watchers.delete(dir)
      }
      if (!info?.isDirectory()) continue
      const existing = watchers.get(dir)
      if (existing) { existing.names = names; continue }
      try {
        const item = { names, dev: info.dev, ino: info.ino, watcher: undefined }
        item.watcher = watch(dir, (_event, filename) => {
          if (filename != null && !item.names.has(filename.toString())) return
          clearTimeout(debounce)
          debounce = setTimeout(() => { void schedule() }, 150)
          debounce.unref?.()
        })
        item.watcher.on('error', error => {
          if (watchers.get(dir) !== item) return
          item.watcher.close()
          watchers.delete(dir)
          logger?.warn?.(`MCP configuration watcher failed for ${dir}: ${error.message}; polling remains active`)
        })
        item.watcher.unref?.()
        watchers.set(dir, item)
      } catch (error) {
        logger?.warn?.(`cannot watch MCP configuration directory ${dir}: ${error.message}; polling remains active`)
      }
    }
  }

  async function collect() {
    const registered = (ctx.get('workspaceRegistry')?.list?.() ?? []).map(w => w.path).filter(p => typeof p === 'string' && isAbsolute(p)).map(p => resolve(p))
    const directories = [cwd, ...registered, ...(ctx.get('agents')?.list?.() ?? []).map(a => a.session?.header?.cwd)].filter(p => typeof p === 'string' && isAbsolute(p))
    const roots = [...new Set(await Promise.all(directories.map(path => projectRoot(path, registered))))].sort()
    await syncWatchers(roots)
    const user = await readMcpFile(userPath)
    const global = user ?? legacyConfig ?? {}
    normalizeConfig(global)
    const combined = { ...global, servers: { ...(global.servers ?? {}) } }
    const projectNames = Object.create(null)
    for (const root of projectCache.keys()) if (!roots.includes(root)) { projectCache.delete(root); projectErrors.delete(root) }
    for (const root of roots) {
      const path = mcpFilePaths(root, home).workspace
      let project
      try {
        project = await readMcpFile(path)
        projectErrors.delete(root)
        if (project) projectCache.set(root, project)
        else projectCache.delete(root)
      } catch (error) {
        if (projectErrors.get(root) !== error.message) logger?.warn?.(`cannot load workspace MCP config: ${error.message}`)
        projectErrors.set(root, error.message)
        project = projectCache.get(root)
      }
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
    if (fiber) { await fiber.dispose(); fiber = undefined; fingerprint = undefined }
    if (stopped) return
    fiber = await ctx.plugin({ name: 'mcp-connector-file-runtime', apply: inner => mount(inner, next.combined, { store, projectNames: next.projectNames, projectRoots: next.projectRoots }) })
    fingerprint = key
  }
  function schedule() {
    if (stopped) return pending
    requested = true
    if (initializing) return pending
    if (!running) {
      running = true
      pending = (async () => {
        while (requested && !stopped) {
          requested = false
          try { await reconcile() } catch (error) { logger?.warn?.(`MCP configuration reload failed: ${error.message}`) }
        }
      })().finally(() => { running = false })
    }
    return pending
  }
  try { await reconcile() } catch (error) {
    stopped = true
    clearTimeout(debounce)
    for (const item of watchers.values()) item.watcher.close()
    throw error
  }
  initializing = false
  if (requested) void schedule()
  timer = setInterval(schedule, intervalMs)
  timer.unref?.()
  ctx.effect(() => async () => {
    stopped = true
    clearInterval(timer)
    clearTimeout(debounce)
    await pending
    for (const item of watchers.values()) item.watcher.close()
    watchers.clear()
    await fiber?.dispose()
  }, 'mcp-connector: file configuration')
  return { refresh: schedule, store }
}

export { inside as isWithinWorkspace }
