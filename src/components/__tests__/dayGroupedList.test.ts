import { flattenSections } from "../DayGroupedList";
import { groupByDay } from "../../lib/daySections";

type Row = { id: number; date: string };

describe("flattenSections", () => {
  it("puts each day's header before its rows and records sticky indices", () => {
    const rows: Row[] = [
      { id: 3, date: "2026-12-12" },
      { id: 2, date: "2026-12-12" },
      { id: 1, date: "2026-12-10" },
    ];
    const sections = groupByDay(rows, (r) => r.date, () => null, false);
    const { cells, headerIndices } = flattenSections(sections, (r) =>
      String(r.id),
    );
    expect(cells.map((c) => c.key)).toEqual([
      "day:2026-12-12",
      "row:3",
      "row:2",
      "day:2026-12-10",
      "row:1",
    ]);
    expect(headerIndices).toEqual([0, 3]);
    expect(cells.filter((c) => c.kind === "row").map((c) => c.kind === "row" && c.first)).toEqual([
      true,
      false,
      true,
    ]);
  });
});
