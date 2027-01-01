import crypto from 'node:crypto';
import type { PoolClient } from 'pg';

export interface FinancialAuditInput {
  organizationId: string;
  actorProfileId?: string | null;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string;
  previousState?: unknown;
  newState?: unknown;
  reason?: string | null;
  relatedContractId?: string | null;
  affectedParticipantId?: string | null;
  relatedOperationId?: string | null;
  approvalProfileId?: string | null;
  ipAddress?: string | null;
}

/**
 * Grava entrada imutável com encadeamento criptográfico SHA-256 em financial_audit_logs.
 * O trigger trg_financial_audit_immutable impede UPDATE ou DELETE no PostgreSQL.
 */
export async function recordFinancialAuditLog(
  client: PoolClient,
  input: FinancialAuditInput
): Promise<{ id: string; entryHash: string; previousHash: string }> {
  const prevRoleRes = await client.query<{ r: string | null }>(`SELECT current_setting('app.role', true) AS r`);
  const prevRole = prevRoleRes.rows[0]?.r ?? '';

  await client.query(`SELECT set_config('app.role', 'system', true)`);
  try {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('fin_audit:' || $1))`, [input.organizationId]);

    const prevRes = await client.query<{ entry_hash: string }>(
      `SELECT entry_hash FROM public.financial_audit_logs
       WHERE organization_id = $1
       ORDER BY created_at DESC, id DESC
       LIMIT 1`,
      [input.organizationId]
    );
    const previousHash = prevRes.rows[0]?.entry_hash || 'GENESIS_PROTEGE_FINANCIAL_AUDIT_2026';

    const prevJson = input.previousState !== undefined ? JSON.stringify(input.previousState) : null;
    const newJson = input.newState !== undefined ? JSON.stringify(input.newState) : null;
    const timestampIso = new Date().toISOString();

    const payload = [
      previousHash,
      input.organizationId,
      input.actorProfileId ?? 'system',
      input.actorRole,
      input.action,
      input.entityType,
      input.entityId,
      prevJson ?? '',
      newJson ?? '',
      input.reason ?? '',
      input.relatedContractId ?? '',
      input.affectedParticipantId ?? '',
      input.relatedOperationId ?? '',
      timestampIso,
    ].join('|');

    const entryHash = crypto.createHash('sha256').update(payload).digest('hex');

    const ins = await client.query<{ id: string }>(
      `INSERT INTO public.financial_audit_logs
       (organization_id, actor_profile_id, actor_role, action, entity_type, entity_id,
        previous_state, new_state, reason, related_contract_id, affected_participant_id,
        related_operation_id, approval_profile_id, ip_address, previous_hash, entry_hash, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,clock_timestamp())
       RETURNING id`,
      [
        input.organizationId,
        input.actorProfileId ?? null,
        input.actorRole,
        input.action,
        input.entityType,
        input.entityId,
        prevJson,
        newJson,
        input.reason ?? null,
        input.relatedContractId ?? null,
        input.affectedParticipantId ?? null,
        input.relatedOperationId ?? null,
        input.approvalProfileId ?? null,
        input.ipAddress ?? null,
        previousHash,
        entryHash,
      ]
    );

    return { id: ins.rows[0].id, entryHash, previousHash };
  } finally {
    await client.query(`SELECT set_config('app.role', $1, true)`, [prevRole]);
  }
}

/**
 * Verifica integridade da cadeia SHA-256 de financial_audit_logs da organização.
 */
export async function verifyFinancialAuditChain(
  client: PoolClient,
  organizationId: string
): Promise<{ totalEntries: number; chainIntact: boolean; brokenAtId: string | null }> {
  const { rows } = await client.query<{ id: string; previous_hash: string; entry_hash: string }>(
    `SELECT id, previous_hash, entry_hash
     FROM public.financial_audit_logs
     WHERE organization_id = $1
     ORDER BY created_at ASC, id ASC`,
    [organizationId]
  );

  let expectedPrev = 'GENESIS_PROTEGE_FINANCIAL_AUDIT_2026';
  for (const row of rows) {
    if (row.previous_hash !== expectedPrev) {
      return { totalEntries: rows.length, chainIntact: false, brokenAtId: row.id };
    }
    expectedPrev = row.entry_hash;
  }
  return { totalEntries: rows.length, chainIntact: true, brokenAtId: null };
}
