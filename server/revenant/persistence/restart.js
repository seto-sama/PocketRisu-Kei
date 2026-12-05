import { withTransaction } from '../../sqlite.js';
const RESTART_ERROR = 'Server restarted during active work';

// A server restart is a hard boundary: sockets, leases and local executors cannot be replayed safely.
function recoverInterruptedGenerationWork(db, restartAt = Date.now()) {
    const sql = db.createTagStore();
    withTransaction(db, () => {
        sql.run`
            UPDATE kometes
            SET status = CASE
                    WHEN status = 'generating' THEN 'interrupted'
                    WHEN status = 'queued' THEN 'cancelled'
                    ELSE status
                END,
                finish_reason = CASE
                    WHEN status IN ('queued', 'generating')
                        THEN COALESCE(finish_reason, 'server_restart')
                    ELSE finish_reason
                END,
                request_spec = CASE
                    WHEN status IN ('queued', 'generating') THEN NULL
                    ELSE request_spec
                END,
                completed_at = CASE
                    WHEN status IN ('queued', 'generating')
                        THEN COALESCE(completed_at, ${restartAt})
                    ELSE completed_at
                END,
                materialized_at = COALESCE(materialized_at, ${restartAt}),
                updated_at = ${restartAt}
            WHERE materialized_at IS NULL OR status IN ('queued', 'generating')
        `;

        sql.run`
            UPDATE zodiac_steps
            SET status = 'failed',
                metadata = json_patch(
                    CASE WHEN json_valid(metadata) THEN metadata ELSE '{}' END,
                    json_object('schemaVersion', 1, 'error', ${RESTART_ERROR})
                ),
                completed_at = COALESCE(completed_at, ${restartAt}),
                updated_at = ${restartAt}
            WHERE status NOT IN ('completed', 'skipped', 'failed')
              AND zodiac_id IN (
                  SELECT zodiac_id FROM zodiacs WHERE status = 'active'
              )
        `;

        sql.run`
            UPDATE zodiac_step_executions
            SET status = 'failed', completed_at = COALESCE(completed_at, ${restartAt}), updated_at = ${restartAt}
            WHERE status NOT IN ('completed', 'skipped', 'failed')
              AND zodiac_id IN (
                  SELECT zodiac_id FROM zodiacs WHERE status = 'active'
              )
        `;

        sql.run`
            UPDATE zodiac_executions
            SET status = 'failed', recipe = '{}', result = NULL,
                error = 'server_restart', completed_at = COALESCE(completed_at, ${restartAt}), updated_at = ${restartAt}
            WHERE status IN ('queued', 'running')
              AND zodiac_id IN (
                  SELECT zodiac_id FROM zodiacs WHERE status = 'active'
              )
        `;

        sql.run`
            UPDATE zodiacs
            SET status = 'failed', completed_at = COALESCE(completed_at, ${restartAt}), updated_at = ${restartAt}
            WHERE status = 'active'
        `;
    });
}

export { recoverInterruptedGenerationWork };
