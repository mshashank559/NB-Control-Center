import type {
  AccessStatus,
  EmergencyAuditEntry,
  EmergencyAuditPage,
  GatewayAppState,
  GatewayStateAck,
} from '@netbounce/shared';

export interface AuditQueryOptions {
  cursor?: string;
  limit?: number;
  onlyUnreplayed?: boolean;
}

export interface AppStateBackend {
  getState(): Promise<GatewayAppState | null>;
  saveState(state: GatewayAppState): Promise<void>;
  hasUsedNonce(nonce: string): Promise<boolean>;
  recordNonce(nonce: string): Promise<void>;
  appendEmergencyAudit(entry: EmergencyAuditEntry): Promise<void>;
  listEmergencyAudits(options?: AuditQueryOptions): Promise<EmergencyAuditPage>;
  markEmergencyAuditsReplayed(ids: string[]): Promise<number>;
}

export class SqliteAppStateBackend implements AppStateBackend {
  constructor(private readonly sql: SqlStorage) {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS app_state (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        payload TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS used_nonces (
        nonce TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS emergency_audit_log (
        id TEXT PRIMARY KEY,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        replayed INTEGER NOT NULL DEFAULT 0
      );
    `);

    // Safe additive column migration for existing SQLite DO instances
    try {
      this.sql.exec('ALTER TABLE emergency_audit_log ADD COLUMN replayed INTEGER NOT NULL DEFAULT 0');
    } catch {
      // Column already exists
    }
  }

  async getState(): Promise<GatewayAppState | null> {
    const rows = this.sql.exec('SELECT payload FROM app_state WHERE id = 1').toArray();
    const first = rows[0] as { payload?: string } | undefined;
    if (!first?.payload) return null;
    return JSON.parse(first.payload) as GatewayAppState;
  }

  async saveState(state: GatewayAppState): Promise<void> {
    this.sql.exec(
      `INSERT INTO app_state (id, payload) VALUES (1, ?)
       ON CONFLICT(id) DO UPDATE SET payload = excluded.payload`,
      JSON.stringify(state)
    );
  }

  async hasUsedNonce(nonce: string): Promise<boolean> {
    const rows = this.sql
      .exec('SELECT nonce FROM used_nonces WHERE nonce = ?', nonce)
      .toArray();
    return rows.length > 0;
  }

  async recordNonce(nonce: string): Promise<void> {
    this.sql.exec(
      'INSERT OR IGNORE INTO used_nonces (nonce, created_at) VALUES (?, ?)',
      nonce,
      new Date().toISOString()
    );
  }

  async appendEmergencyAudit(entry: EmergencyAuditEntry): Promise<void> {
    this.sql.exec(
      'INSERT OR REPLACE INTO emergency_audit_log (id, payload, created_at, replayed) VALUES (?, ?, ?, ?)',
      entry.id,
      JSON.stringify(entry),
      entry.executedAt,
      entry.replayedToDb ? 1 : 0
    );
  }

  async listEmergencyAudits(options: AuditQueryOptions = {}): Promise<EmergencyAuditPage> {
    const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);
    const fetchLimit = limit + 1;

    let rows: Array<{ id: string; payload: string; created_at: string; replayed: number }>;
    if (options.cursor && options.onlyUnreplayed) {
      rows = this.sql
        .exec(
          `SELECT id, payload, created_at, replayed FROM emergency_audit_log
           WHERE replayed = 0 AND (created_at || '|' || id) > ?
           ORDER BY created_at ASC, id ASC LIMIT ?`,
          options.cursor,
          fetchLimit
        )
        .toArray() as typeof rows;
    } else if (options.cursor) {
      rows = this.sql
        .exec(
          `SELECT id, payload, created_at, replayed FROM emergency_audit_log
           WHERE (created_at || '|' || id) > ?
           ORDER BY created_at ASC, id ASC LIMIT ?`,
          options.cursor,
          fetchLimit
        )
        .toArray() as typeof rows;
    } else if (options.onlyUnreplayed) {
      rows = this.sql
        .exec(
          `SELECT id, payload, created_at, replayed FROM emergency_audit_log
           WHERE replayed = 0
           ORDER BY created_at ASC, id ASC LIMIT ?`,
          fetchLimit
        )
        .toArray() as typeof rows;
    } else {
      rows = this.sql
        .exec(
          `SELECT id, payload, created_at, replayed FROM emergency_audit_log
           ORDER BY created_at ASC, id ASC LIMIT ?`,
          fetchLimit
        )
        .toArray() as typeof rows;
    }

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const entries = sliced.map((r) => {
      const parsed = JSON.parse(String(r.payload)) as EmergencyAuditEntry;
      return { ...parsed, replayedToDb: r.replayed === 1 };
    });
    const last = sliced[sliced.length - 1];
    return {
      entries,
      hasMore,
      nextCursor: hasMore && last ? `${last.created_at}|${last.id}` : null,
    };
  }

  async markEmergencyAuditsReplayed(ids: string[]): Promise<number> {
    let updated = 0;
    for (const id of ids) {
      const existing = this.sql
        .exec('SELECT payload FROM emergency_audit_log WHERE id = ?', id)
        .toArray() as Array<{ payload: string }>;
      const row = existing[0];
      if (!row) continue;
      const entry = JSON.parse(row.payload) as EmergencyAuditEntry;
      entry.replayedToDb = true;
      this.sql.exec(
        'UPDATE emergency_audit_log SET replayed = 1, payload = ? WHERE id = ?',
        JSON.stringify(entry),
        id
      );
      updated += 1;
    }
    return updated;
  }
}

export class AppStateController {
  constructor(private readonly backend: AppStateBackend) {}

  async handleRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/state') {
      const state = await this.backend.getState();
      if (!state) {
        return Response.json({ error: 'STATE_NOT_INITIALIZED' }, { status: 404 });
      }
      return Response.json(state);
    }

    if (request.method === 'PUT' && url.pathname === '/state') {
      const incoming = (await request.json()) as GatewayAppState;
      const existing = await this.backend.getState();

      if (existing && incoming.operationId === existing.operationId) {
        const ack: GatewayStateAck = {
          applied: true,
          hostname: existing.hostname,
          accessStatus: existing.accessStatus,
          stateVersion: existing.stateVersion,
          operationId: existing.operationId,
          appliedAt: existing.updatedAt,
        };
        return Response.json(ack);
      }

      if (existing && incoming.stateVersion <= existing.stateVersion) {
        return Response.json(
          {
            applied: false,
            error: `Stale stateVersion ${incoming.stateVersion} <= current ${existing.stateVersion}`,
          },
          { status: 409 }
        );
      }

      const persisted: GatewayAppState = {
        ...incoming,
        updatedAt: new Date().toISOString(),
      };
      await this.backend.saveState(persisted);

      const ack: GatewayStateAck = {
        applied: true,
        hostname: persisted.hostname,
        accessStatus: persisted.accessStatus,
        stateVersion: persisted.stateVersion,
        operationId: persisted.operationId,
        appliedAt: persisted.updatedAt,
      };
      return Response.json(ack);
    }

    if (request.method === 'POST' && url.pathname === '/emergency') {
      const body = (await request.json()) as {
        softwareId: string;
        hostname: string;
        desiredStatus: AccessStatus;
        adminIdentifier: string;
        reason: string;
        nonce: string;
      };

      if (await this.backend.hasUsedNonce(body.nonce)) {
        return Response.json({ error: 'REPLAY_NONCE_REJECTED' }, { status: 409 });
      }

      const existing = await this.backend.getState();
      if (!existing) {
        return Response.json({ error: 'APP_NOT_REGISTERED_IN_GATEWAY' }, { status: 404 });
      }

      await this.backend.recordNonce(body.nonce);
      const nextVersion = existing.stateVersion + 1;
      const executedAt = new Date().toISOString();

      const updated: GatewayAppState = {
        ...existing,
        accessStatus: body.desiredStatus,
        stateVersion: nextVersion,
        operationId: `emergency-${body.nonce}`,
        updatedAt: executedAt,
        updatedBy: body.adminIdentifier,
      };
      await this.backend.saveState(updated);

      const auditEntry: EmergencyAuditEntry = {
        id: crypto.randomUUID(),
        softwareId: body.softwareId,
        hostname: body.hostname,
        adminIdentifier: body.adminIdentifier,
        previousStatus: existing.accessStatus,
        newStatus: body.desiredStatus,
        stateVersion: nextVersion,
        reason: body.reason,
        nonce: body.nonce,
        executedAt,
        replayedToDb: false,
      };

      return Response.json({
        applied: true,
        state: updated,
        auditEntry,
      });
    }

    if (request.method === 'POST' && url.pathname === '/nonce-check') {
      const { nonce } = (await request.json()) as { nonce?: string };
      if (!nonce) {
        return Response.json({ error: 'MISSING_NONCE' }, { status: 400 });
      }
      if (await this.backend.hasUsedNonce(nonce)) {
        return Response.json({ error: 'REPLAY_NONCE_REJECTED' }, { status: 409 });
      }
      await this.backend.recordNonce(nonce);
      return Response.json({ accepted: true });
    }

    if (request.method === 'POST' && url.pathname === '/audit-index') {
      const entry = (await request.json()) as EmergencyAuditEntry;
      await this.backend.appendEmergencyAudit(entry);
      return Response.json({ recorded: true });
    }

    if (request.method === 'GET' && url.pathname === '/audit-index') {
      const cursor = url.searchParams.get('cursor') ?? undefined;
      const limitParam = url.searchParams.get('limit');
      const onlyUnreplayed = url.searchParams.get('onlyUnreplayed') === 'true';
      const page = await this.backend.listEmergencyAudits({
        cursor,
        limit: limitParam ? Number(limitParam) : undefined,
        onlyUnreplayed,
      });
      return Response.json(page);
    }

    if (request.method === 'POST' && url.pathname === '/audit-index/mark-replayed') {
      const { ids } = (await request.json()) as { ids?: string[] };
      const updated = await this.backend.markEmergencyAuditsReplayed(ids ?? []);
      return Response.json({ updated });
    }

    return Response.json({ error: 'NOT_FOUND' }, { status: 404 });
  }
}

export class AppStateDO implements DurableObject {
  private readonly controller: AppStateController;

  constructor(private readonly state: DurableObjectState) {
    const backend = new SqliteAppStateBackend(state.storage.sql);
    this.controller = new AppStateController(backend);
  }

  async fetch(request: Request): Promise<Response> {
    return this.state.blockConcurrencyWhile(() => this.controller.handleRequest(request));
  }
}
