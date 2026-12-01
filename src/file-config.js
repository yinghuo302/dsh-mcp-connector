/** MCP JSON interoperability and atomic user configuration persistence. */
import { readFile, mkdir, open, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { McpConnectorConfigError, normalizeConfig } from './config.js'

async function readDocument(path) {
  let text
  try { text = await readFile(path, 'utf8') } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  let document
  try { document = JSON.parse(text) } catch { throw new McpConnectorConfigError(`${path}: invalid JSON`) }
  if (!document || typeof document !== 'object' || Array.isArray(document)
    || !document.mcpServers || typeof document.mcpServers !== 'object' || Array.isArray(document.mcpServers)) {
    throw new McpConnectorConfigError(`${path}: expected an object with an mcpServers map`)
  }
  return document
}

/** Parse the common mcpServers format and validate connector entries. */
export async function readMcpFile(path) {
  const document = await readDocument(path)
  if (!document) return undefined
  const servers = Object.create(null)
  for (const [name, value] of Object.entries(document.mcpServers)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new McpConnectorConfigError(`${path}: mcpServers.${name} must be an object`)
    const entry = { ...value }
    if (entry.disabled !== undefined) {
      if (typeof entry.disabled !== 'boolean' || (entry.enabled !== undefined && entry.enabled !== !entry.disabled)) throw new McpConnectorConfigError(`${path}: mcpServers.${name} has invalid or conflicting enabled/disabled flags`)
      entry.enabled = !entry.disabled
      delete entry.disabled
    }
    if (entry.httpUrl !== undefined) {
      if (entry.url !== undefined && entry.url !== entry.httpUrl) throw new McpConnectorConfigError(`${path}: mcpServers.${name} has conflicting url and httpUrl`)
      entry.url = entry.httpUrl
      delete entry.httpUrl
    }
    if (entry.type !== undefined) {
      const canonical = value => value === 'http' ? 'streamable-http' : value
      if (entry.transport !== undefined && canonical(entry.type) !== canonical(entry.transport)) throw new McpConnectorConfigError(`${path}: mcpServers.${name} has conflicting type and transport`)
      entry.transport = entry.type
      delete entry.type
    }
    // The common JSON dialect uses ${NAME}; the connector's resolver uses ${env:NAME}.
    const convert = value => typeof value === 'string' ? value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, '${env:$1}') : value
    for (const key of ['command', 'cwd', 'url']) if (key in entry) entry[key] = convert(entry[key])
    if (Array.isArray(entry.args)) entry.args = entry.args.map(convert)
    for (const key of ['env', 'headers']) if (entry[key] && typeof entry[key] === 'object' && !Array.isArray(entry[key])) entry[key] = Object.fromEntries(Object.entries(entry[key]).map(([k, v]) => [k, convert(v)]))
    servers[name] = entry
  }
  const options = document.dshMcpConnector ?? {}
  if (!options || typeof options !== 'object' || Array.isArray(options) || 'servers' in options) throw new McpConnectorConfigError(`${path}: dshMcpConnector must be an options object without servers`)
  const config = { ...options, servers }
  try { normalizeConfig(config) } catch (error) { throw new McpConnectorConfigError(`${path}: ${error.message}`) }
  return config
}

/** Persist the editable global config while preserving other applications' keys. */
export async function writeMcpFile(path, config) {
  normalizeConfig(config)
  const document = await readDocument(path) ?? { mcpServers: {} }
  const { servers = {}, ...options } = config
  document.mcpServers = servers
  if (Object.keys(options).length) document.dshMcpConnector = options
  else delete document.dshMcpConnector
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temporary = join(dirname(path), `.mcp-${randomUUID()}.tmp`)
  let file
  try {
    file = await open(temporary, 'wx', 0o600)
    await file.writeFile(`${JSON.stringify(document, null, 2)}\n`, 'utf8')
    await file.close(); file = undefined
    await rename(temporary, path)
  } finally {
    await file?.close()
    await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error })
  }
}

export function mcpFilePaths(workspace, home = homedir()) {
  return { user: join(home, '.agents', 'mcp.json'), workspace: workspace ? join(workspace, '.mcp.json') : undefined }
}
