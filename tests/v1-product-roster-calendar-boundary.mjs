import assert from "node:assert/strict";
import { fixture, seedScenario, schoolId } from "./v1-product/roster-unblock-fixtures.mjs";

const f = await fixture();
try {
  await seedScenario(f, { date: "2026-12-30" });
  const db = await f.db("calendar");
  const { results } = await db.prepare(`
    SELECT y.year, y.released, m.data_json FROM calendar_years y
    LEFT JOIN calendar_metadata m USING(school_id, year)
    WHERE y.school_id=? ORDER BY y.year
  `).bind(schoolId).all();
  assert.deepEqual(results.map(row => {
    const { StartDate, EndDate } = JSON.parse(row.data_json);
    return [row.year, row.released, StartDate, EndDate];
  }), [
    [2026, 1, "2026-12-30", "2026-12-31"],
    [2027, 1, "2027-01-01", "2027-01-05"],
  ]);
  console.log("PASS synthetic Roster week covers both released calendar years");
} finally { await f.close(); }
