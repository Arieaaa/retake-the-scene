import { createHandler } from './api/handler';
import { SitesRepository } from './store/sites';
import type { ConfiguredAgent } from './agents';

export { createAgentFromEnv } from './agents';

export function createSiteHandler(database: ConstructorParameters<typeof SitesRepository>[0], origin: string, agent?: ConfiguredAgent) {
  return createHandler({ repository: new SitesRepository(database), origin, agent });
}
