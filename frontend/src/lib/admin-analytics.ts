export type Generation = {
  id: string; owner_id: string | null; project_id: string | null;
  provider: 'openai' | 'fal' | 'runpod' | 'vast'; status: string; created_at: string;
  model?: string | null; action?: string; input_tokens?: number | null;
  output_tokens?: number | null; runtime_ms?: number | null; worker_metadata?: { waiting_ms?: number | null; cold_boot_ms?: number | null; execution_ms?: number | null;
    vast_market?: { offers_available?: number; cheapest_dollars_per_hour?: number | null; gpu_types?: Record<string, number>; workers_running?: number; workers_stopped?: number } | null;
    vast_worker?: { instance_id?: number; machine_id?: number | null; gpu_name?: string | null; gpu_ram_gb?: number | null; cpu_ram_gb?: number | null; tflops?: number | null; reliability?: number | null; location?: string | null; dollars_per_hour?: number | null } | null } | null;
  gpu_rate_cents_per_hour?: number | null;
  revenue: number; cost: number | null;
};
export type AdminUser = { id: string; email: string; full_name: string; created_at: string; balance_cents: number };
export type UsageRow = Omit<Generation, 'revenue' | 'cost'> & { external_id: string | null; estimated_cost_cents: number | null; rate_snapshot?: { cents_per_hour?: number | null } | null };
export type RenderRow = Omit<Generation, 'provider' | 'revenue' | 'cost'> & { charged_cents: number | null; runpod_job_id?: string | null };
export type VoiceGenerationRow = {
  id: string; owner_id: string | null; name: string; scope: 'platform' | 'private';
  status: string; created_at: string; completed_at: string | null;
};

export function configuredRate(value: string | undefined): number | null {
  if (value === undefined || value.trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

export function tokenCost(input: number, cached: number, output: number, rates: { input: number | null; cached: number | null; output: number | null }) {
  if (rates.input === null || rates.cached === null || rates.output === null) return null;
  return (Math.max(0, input - cached) * rates.input + cached * rates.cached + output * rates.output) / 1_000_000;
}

export function isVoiceGeneration(row: Pick<Generation, 'action'>) {
  return row.action === 'Platform voice' || row.action === 'Private voice';
}

export function generations(renders: RenderRow[], usage: UsageRow[], voices: VoiceGenerationRow[], legacyRate: number | null): Generation[] {
  const recorded = new Map(usage.filter(row => row.provider === 'runpod' || row.provider === 'vast').map(row => [row.external_id, row]));
  return [
    ...renders.map(row => {
      const snapshot = recorded.get(row.id);
      const provider = row.runpod_job_id?.startsWith('vast:') ? 'vast' as const : 'runpod' as const;
      return { ...row, provider, revenue: Number(row.charged_cents ?? 0),
        runtime_ms: snapshot?.runtime_ms ?? row.runtime_ms,
        gpu_rate_cents_per_hour: snapshot?.rate_snapshot?.cents_per_hour ?? (provider === 'runpod' ? legacyRate : null),
        cost: snapshot ? snapshot.estimated_cost_cents :
          (provider === 'runpod' && legacyRate !== null && Number(row.runtime_ms) > 0 ? Number(row.runtime_ms) / 3_600_000 * legacyRate : null) };
    }),
    ...usage.filter(row => row.provider === 'openai' || row.provider === 'fal').map(row => ({ ...row, revenue: 0, cost: row.estimated_cost_cents })),
    ...voices.map(row => ({
      id: row.id, owner_id: row.owner_id, project_id: null, provider: 'vast' as const,
      status: row.status === 'ready' || row.status === 'archived' ? 'completed' : row.status,
      created_at: row.created_at, model: 'Qwen voice',
      action: row.scope === 'platform' ? 'Platform voice' : 'Private voice',
      runtime_ms: null, gpu_rate_cents_per_hour: null, revenue: 0, cost: null,
    })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
}
export function summarize(rows: Generation[]) {
  const revenue = rows.reduce((sum, row) => sum + row.revenue, 0);
  const cost = rows.reduce((sum, row) => sum + Number(row.cost ?? 0), 0);
  const unknown = rows.filter(row => row.cost === null).length;
  const completed = rows.filter(row => row.status === 'completed').length;
  const failed = rows.filter(row => ['failed', 'cancelled'].includes(row.status)).length;
  return { count: rows.length, revenue, cost, unknown, completed, failed,
    margin: revenue - cost, active: rows.length - completed - failed,
    successRate: completed + failed ? completed / (completed + failed) * 100 : null };
}

