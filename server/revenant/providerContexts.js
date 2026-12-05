import { queryRequestLogMetadataById } from '../logs/requestLogs.js';
import { recordProviderContext } from '../logs/providerContexts.js';

function recordGenerationProviderContext(job, context) {
    if (!job.chatId) return;
    try {
        const metadata = queryRequestLogMetadataById(job.jobId);
        if (!metadata?.model) return;
        recordProviderContext({
            responseId: job.chatId,
            jobId: job.jobId,
            adapterKind: job.adapterKind,
            model: metadata.model,
            context,
            createdAt: job.createdAt,
        });
    } catch (error) {
        console.error('[GenerationJob] Failed to save thought context:', error);
    }
}

export { recordGenerationProviderContext };
