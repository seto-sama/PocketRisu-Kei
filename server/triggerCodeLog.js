import { triggerCodeLogEntries } from '../shared/triggerCode.mjs';

function createTriggerCodeLogger(logger) {
    return removed => {
        for (const entry of triggerCodeLogEntries(removed)) logger.warn(entry.message, entry.description);
    };
}

export { createTriggerCodeLogger };
