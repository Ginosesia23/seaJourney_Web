/** The next monthly anniversary of an annual contract, clamped to month-end in UTC. */
export function nextSeatAnniversary(anchor: number, now: number): number {
  const start = new Date(anchor * 1000);
  const today = new Date(now * 1000);
  for (let offset = 0; offset <= 1; offset++) {
    const year = today.getUTCFullYear();
    const month = today.getUTCMonth() + offset;
    const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const date =
      Date.UTC(
        year,
        month,
        Math.min(start.getUTCDate(), last),
        start.getUTCHours(),
        start.getUTCMinutes(),
        start.getUTCSeconds(),
      ) / 1000;
    if (date > now) return date;
  }
  throw new Error('Invalid seat billing date');
}

// Multiple open records for one person must never multiply the Stripe quantity.
export function distinctCrew<
  T extends { user_id: string; grandfather_crew_boost?: boolean | null },
>(rows: T[], vesselAccounts: Set<string>): T[] {
  const crew = new Map<string, T>();
  for (const row of rows) {
    if (!row.user_id || vesselAccounts.has(row.user_id)) continue;
    if (!crew.has(row.user_id) || row.grandfather_crew_boost) crew.set(row.user_id, row);
  }
  return [...crew.values()];
}
