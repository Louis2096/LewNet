import type { FastifyBaseLogger } from 'fastify';
import type { Knex } from 'knex';
import type { AppContext } from '../context';
import { nowIso } from '../db/index';

export interface JobDef {
  name: string;
  description?: string;
  intervalMinutes: number;
  /** Returns an optional status message. */
  run(ctx: AppContext): Promise<string | void>;
}

export interface JobStatus {
  name: string;
  description?: string;
  intervalMinutes: number;
  lastRunAt: string | null;
  lastStatus: string | null;
  lastMessage: string | null;
  running: boolean;
}

export class JobScheduler {
  private jobs = new Map<string, JobDef>();
  private timer?: NodeJS.Timeout;
  private running = new Set<string>();
  private ctx?: AppContext;

  constructor(
    private readonly db: Knex,
    private readonly log: FastifyBaseLogger,
  ) {}

  register(job: JobDef): void {
    this.jobs.set(job.name, job);
  }

  list(): JobDef[] {
    return [...this.jobs.values()];
  }

  start(ctx: AppContext, tickMs = 60_000): void {
    this.ctx = ctx;
    this.stop();
    const tick = () => {
      this.runDue().catch((err) => this.log.error({ err }, 'Job-Scheduler-Fehler'));
    };
    setTimeout(tick, 5_000).unref();
    this.timer = setInterval(tick, tickMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  async status(): Promise<JobStatus[]> {
    const rows = (await this.db('job_runs').select()) as Array<{ name: string; last_run_at: string | null; last_status: string | null; last_message: string | null }>;
    const byName = new Map(rows.map((r) => [r.name, r]));
    return this.list().map((j) => ({
      name: j.name,
      description: j.description,
      intervalMinutes: j.intervalMinutes,
      lastRunAt: byName.get(j.name)?.last_run_at ?? null,
      lastStatus: byName.get(j.name)?.last_status ?? null,
      lastMessage: byName.get(j.name)?.last_message ?? null,
      running: this.running.has(j.name),
    }));
  }

  async runDue(): Promise<void> {
    const rows = (await this.db('job_runs').select('name', 'last_run_at')) as Array<{ name: string; last_run_at: string | null }>;
    const last = new Map(rows.map((r) => [r.name, r.last_run_at]));
    for (const job of this.jobs.values()) {
      const l = last.get(job.name);
      const due = !l || Date.parse(l) + job.intervalMinutes * 60_000 <= Date.now();
      if (due) await this.run(job.name);
    }
  }

  async run(name: string, ctx = this.ctx): Promise<{ status: string; message: string | null }> {
    const job = this.jobs.get(name);
    if (!job || !ctx) throw new Error(`Job ${name} unbekannt`);
    if (this.running.has(name)) return { status: 'running', message: 'Läuft bereits' };
    this.running.add(name);
    let status = 'ok';
    let message: string | null = null;
    try {
      message = (await job.run(ctx)) ?? null;
    } catch (err) {
      status = 'error';
      message = err instanceof Error ? err.message : String(err);
      this.log.error({ err, job: name }, 'Job fehlgeschlagen');
    } finally {
      this.running.delete(name);
    }
    await this.db('job_runs')
      .insert({ name, last_run_at: nowIso(), last_status: status, last_message: message })
      .onConflict('name')
      .merge();
    return { status, message };
  }
}
