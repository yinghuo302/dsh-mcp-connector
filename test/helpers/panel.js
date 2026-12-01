import { API_PATHS } from '../../src/api.js'
import { createFakeContext, createWebHarness, invokeRoute } from './fake-ctx.js'

/** Exercise the same authenticated management routes as the settings panel. */
export function createPanelContext(services = {}) {
  const web = createWebHarness()
  const harness = createFakeContext({ services: { ...services, webServer: web.webServer, connection: web.connection } })
  return Object.assign(harness, {
    async status() {
      const response = await invokeRoute(web.routes.get(API_PATHS.state))
      if (response.status !== 200) throw new Error(`state returned ${response.status}`)
      return response.body
    },
    async action(action, server) {
      const response = await invokeRoute(web.routes.get(API_PATHS.action), { method: 'POST', body: { action, server } })
      if (response.status !== 200) throw new Error(response.body.error)
      return response.body.server
    },
  })
}
