/** Read MCP JSON files without altering the existing Cordis configuration. */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { McpConnectorConfigError, normalizeConfig } from './config.js'

/** Parse the common mcpServers format and validate each connector entry. */
export async function readMcpFile(path) {
  let text
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return undefined
    throw error
  }
  let document
  try { document = JSON.parse(text) } catch {
    throw new McpConnectorConfigError(`${path}: invalid JSON`)
  }
  if (!document || typeof document !== 'object' || Array.isArray(document)
    || !document.mcpServers || typeof document.mcpServers !== 'object' || Array.isArray(document.mcpServers)) {
    throw new McpConnectorConfigError(`${path}: expected an object with an mcpServers map`)
  }
  const servers = Object.create(null)
  for (const [name, value] of Object.entries(document.mcpServers)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new McpConnectorConfigError(`${path}: mcpServers.${name} must be an object`)
    }
    const entry = { ...value }
    if (entry.type !== undefined) {
      if (entry.transport !== undefined && entry.type !== entry.transport) {
        throw new McpConnectorConfigError(`${path}: mcpServers.${name} has conflicting type and transport`)
      }
      entry.transport = entry.type
      delete entry.type
    }
    servers[name] = entry
  }
  try { normalizeConfig({ servers }) } catch (error) {
    throw new McpConnectorConfigError(`${path}: ${error.message}`)
  }
  return { servers }
}

/** Resolve the standard user and workspace MCP configuration paths. */
export function mcpFilePaths(workspace, home = homedir()) {
  return { user: join(home, '.agents', 'mcp.json'), workspace: workspace ? join(workspace, '.mcp.json') : undefined }
}
