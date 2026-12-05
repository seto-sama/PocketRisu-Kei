import { installRevenantWorkflowRoutes } from './workflowRoutes.js';
import { installRevenantJobRoutes } from './jobRoutes.js';

function installRevenantGenerationRoutes(app, deps) {
    installRevenantWorkflowRoutes(app, deps);
    installRevenantJobRoutes(app, deps);
}

export {
    installRevenantGenerationRoutes,
};
export * from './imageRoutes.js';
