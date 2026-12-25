// Mapping runs before any billable voice turn. Only retry a definitive model
// removal here. Other failures belong to the existing leased job retry path.
export async function mapWithAvailableModel<T>(
  request: (model: string) => Promise<T>,
  report: (model: string, status?: number, code?: string) => void,
): Promise<T> {
  for (const model of ["gpt-5.4-mini", "gpt-4.1-mini"]) {
    try {
      return await request(model);
    } catch (error) {
      const { status, code } = (error ?? {}) as { status?: number; code?: string };
      report(model, status, code);
      if (status !== 404 || code !== "model_not_found" || model === "gpt-4.1-mini") throw error;
    }
  }
  throw new Error("Speaker mapping unavailable");
}
