import { teacherOffload } from "./offloads.js";
import { allowed, classRows, ftSubject, tgLoad } from "./ip-policy.js";
import { canDeploy, groupIds, ids, shortName } from "./teacher-policy.js";
import { dutyTotals } from "./safety-policy.js";
import { sheet } from "./table.js";
import { excelButtons } from "./excel.js";
import { button, el } from "./ui.js";

const levels = ["P1", "P2", "P3", "P4", "P5", "P6"];
const sum = (values) => values.reduce((a, b) => a + b, 0);
const decimal = new Intl.NumberFormat("en", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
  useGrouping: false,
});
const round = (n) => (n == null ? "" : Number(decimal.format(n)));
const code = (item) => shortName(item).trim().toUpperCase();
export const pd = (s) =>
  code(s) === "PD" || s.id === "da7a0002-0000-4000-8000-000000000030";
const partTime = /^(4\/5|PTES|PART.TIME)/;
const supplementary = /^(UT|FAJT|CAJT|SRE)$/;
function profile(t, plan) {
  const membership = groupIds(t, plan);
  const groups = plan.groups.filter((g) => membership.has(g.id));
  const role = plan.appointments.find((a) => a.id === t.appointmentId);
  const tags = groups.map(code);
  const title = role ? code(role) : "";
  const part = tags.some((x) => partTime.test(x));
  const excluded = tags.some((x) => supplementary.test(x));
  const leadership =
    tags.includes("SL") ||
    /^(P|VP|SENO|SNR SENO|COUNSELLOR|SC)$|^VP\(|SCHOOL COUNSELLOR/.test(title);
  const { percent, cap } = teacherOffload(plan, {
    appointments: t.acting ? [] : [t.appointmentId],
    acting: t.acting ? [t.appointmentId] : [],
    groups: ids(t.employmentIds),
  });
  return {
    t,
    part,
    excluded,
    leadership,
    full: !part && !excluded && !leadership,
    hod: tags.includes("HOD") || /^HOD\b/.test(title),
    junior: tags.some((x) => /^JNR KP/.test(x)) || /^(SH|LH|AYH)\b/.test(title),
    fajt: tags.includes("FAJT"),
    retainedPercent: Math.max(0, 100 - percent),
    cap: cap ?? Infinity,
    actual: 0,
    form: 0,
    periods: new Map(),
  };
}
function mode(values) {
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const max = Math.max(...counts.values());
  return [...counts]
    .filter(([, n]) => n === max)
    .map(([v]) => v)
    .sort((a, b) => a - b)
    .join(", ");
}
function occupancy(staff, demand, specialist) {
  const actual = staff.map((p) => p.actual);
  if (!staff.length) return ["", "", "", "", "", 0];
  const benchmarks = staff.map((p) =>
    specialist
      ? p.form + demand
      : Math.min(p.cap, p.form + (p.retainedPercent * demand) / 100),
  );
  return [
    demand == null
      ? ""
      : decimal.format(Math.min(...benchmarks)) +
        " – " +
        decimal.format(Math.max(...benchmarks)),
    Math.max(...actual),
    mode(actual),
    round(sum(actual) / actual.length),
    Math.min(...actual),
    staff.length,
  ];
}

export function schoolReport(plan) {
  const subjects = plan.subjects.filter((s) => !pd(s));
  const staff = plan.teachers.filter(canDeploy).map((t) => profile(t, plan));
  const people = new Map(staff.map((p) => [p.t.id, p]));
  const duties = dutyTotals(plan.safety);
  for (const p of staff) p.duties = p.actual = duties.get(p.t.id) || 0;
  let planned = sum(plan.safety.map((d) => d.days.length));
  const multiple = "Multiple levels";
  const bands = [...levels, multiple];
  const matrix = new Map(
    subjects.map((s) => [s.id, Object.fromEntries(bands.map((l) => [l, 0]))]),
  );
  const allocations = new Map();
  const cells = new Map(subjects.map((s) => [s.id, []]));
  const key = (row, id) => row + "|" + id;
  for (const a of plan.ip?.assignments ?? []) {
    const k = key(a.rowId, a.subjectId);
    if (!allocations.has(k)) allocations.set(k, []);
    allocations.get(k).push(a.teacherId);
  }
  const rows = [
    ...classRows(plan),
    ...(plan.ip?.rows ?? []).filter((r) => !r.classId),
  ];
  for (const row of rows) {
    const scope = row.levels ?? [row.level];
    const level = scope.length > 1 ? multiple : scope[0];
    for (const s of subjects) {
      const assigned = allocations.get(key(row.id, s.id)) || [];
      if (
        !assigned.length &&
        (row.classId ? !allowed(plan, row, s) : row.subjectId !== s.id)
      )
        continue;
      const raw =
        (!row.classId && row.weeklyPeriods) || tgLoad(plan, scope, s.id);
      const periods = Number(raw) || 0;
      if (!periods) continue;
      planned += periods * Math.max(1, assigned.length);
      cells.get(s.id).push({ level, periods });
      for (const id of assigned) {
        const p = people.get(id);
        if (!p) continue;
        matrix.get(s.id)[level] += periods;
        p.actual += periods;
        if (ftSubject(s) || code(s) === "FORM") p.form += periods;
        p.periods.set(s.id, (p.periods.get(s.id) || 0) + periods);
      }
    }
  }
  const actual = sum(staff.map((p) => p.actual)),
    full = staff.filter((p) => p.full).length;
  const demand = full ? actual / full : null;
  const category = (s) =>
    ftSubject(s) || code(s) === "FORM"
      ? "Form"
      : plan.specifics?.[s.id]?.teaching === false
        ? "Non teaching"
        : "Teaching";
  const shared = [...cells.values()].some((list) =>
    list.some((c) => c.level === multiple),
  );
  const shown = shared ? bands : levels;
  const assigned = [
    ["Category", ...subjects.map(category)],
    ...shown.map((l) => [l, ...subjects.map((s) => matrix.get(s.id)[l])]),
    ["Total", ...subjects.map((s) => sum(Object.values(matrix.get(s.id))))],
  ];
  const specialistAverages = new Map();
  const averages = [],
    loads = [],
    individual = [],
    included = [];
  const regular = staff.filter((p) => !p.excluded && !p.leadership);
  const groups = [
    ["Teacher", regular.filter((p) => !p.part && !p.hod && !p.junior)],
    ["4/5 Load / PTES", regular.filter((p) => p.part)],
    ["HOD", regular.filter((p) => p.hod)],
    ["Jnr KP", regular.filter((p) => p.junior)],
  ];
  for (const s of subjects.filter((s) => plan.specifics?.[s.id]?.specialist)) {
    const label = shortName(s);
    const selected = staff.filter((p) => ids(p.t.subjectIds).includes(s.id));
    const periods = (p) => p.periods.get(s.id) || 0;
    const core = selected.filter((p) => periods(p) && !p.fajt);
    included.push({
      label,
      teachers: core.map((p) => p.t.ttbName + " (" + periods(p) + ")"),
    });
    const extra = selected.filter((p) => periods(p) && p.fajt);
    const total = sum(core.map(periods)),
      avg = core.length ? total / core.length : null;
    specialistAverages.set(s.id, round(avg));
    averages.push([
      label,
      total,
      core.length,
      round(avg),
      extra.length
        ? sum(extra.map(periods)) + " periods · " + extra.length + " FAJT"
        : "None",
    ]);
    const list = cells.get(s.id);
    const breakdown = shown.map((l) => {
      const values = list.filter((c) => c.level === l).map((c) => c.periods);
      if (!values.length) return "";
      return (
        [...new Set(values)]
          .map((v) => values.filter((x) => x === v).length + " × " + v)
          .join(" + ") +
        " = " +
        sum(values)
      );
    });
    loads.push([
      label,
      ...breakdown,
      sum(list.map((c) => c.periods)),
      core.length,
      round(sum(core.map((p) => (p.part ? 0.8 : 1)))),
      round(avg),
    ]);
    for (const p of selected)
      individual.push([
        p.t.ttbName,
        label,
        periods(p),
        round(avg),
        avg ? round((100 * periods(p)) / avg) + "%" : "",
      ]);
    groups.push([label, core, true]);
  }
  const columns = groups.map(([, list, specialist]) =>
    occupancy(list, demand, specialist),
  );
  const measures = [
    "Individual benchmark span",
    "Max",
    "Modal",
    "Avg",
    "Min",
    "Teacher headcount",
  ];
  return {
    planned,
    included,
    actual,
    full,
    demand,
    staff,
    specialistAverages,
    reports: [
      [
        "Assigned subject periods by level",
        ["Level", ...subjects.map(shortName)],
        assigned,
      ],
      [
        "Average specialist periods per assigned teacher",
        [
          "Subject",
          "Assigned specialist periods",
          "Assigned teachers",
          "Average periods per teacher",
          "FAJT supplementary",
        ],
        averages,
      ],
      [
        "Subject specific load",
        [
          "Subject",
          ...shown,
          "Demand",
          "Teachers",
          "Effective capacity",
          "Specialist average",
        ],
        loads,
      ],
      [
        "Individual specialist allocation",
        [
          "Teacher",
          "Specialist subject",
          "Individual specialist periods",
          "Specialist average",
          "Specialist %",
        ],
        individual,
      ],
      [
        "Occupancy reference",
        ["Measure", ...groups.map((g) => g[0])],
        measures.map((m, i) => [m, ...columns.map((c) => c[i])]),
      ],
    ],
  };
}

export function schoolStats(root, ctx) {
  const board = el("div", null, "school-stats");
  root.append(board);
  let version;
  const tables = [];
  function destroy() {
    for (const table of tables) table.destroy();
    tables.length = 0;
    board.replaceChildren();
  }
  function update() {
    const plan = ctx.plan;
    if (version === plan.revision) return;
    version = plan.revision;
    destroy();
    const { planned, actual, full, demand, reports, included } =
      schoolReport(plan);
    const summary = el("dl");
    for (const [label, value] of [
      ["Planned man-periods", planned],
      ["Actual assigned periods", actual],
      ["Full-time teachers", full],
      ["Schoolwide demand", demand == null ? "N/A" : round(demand)],
    ]) {
      const item = el("div");
      item.append(el("dt", label), el("dd", String(value)));
      summary.append(item);
    }
    summary.children[0].title =
      "Weekly load for each offered class or TG, counting at least one teacher, plus all safety slots. Blank loads contribute zero.";
    summary.children[1].title =
      "Assigned IP periods including Form, plus filled safety slots. PD is excluded.";
    summary.children[2].title =
      "Deploy staff excluding school leaders, SENOs, counsellors, part time staff, UT, FAJT, CAJT and SRE.";
    summary.lastChild.title =
      actual + " assigned periods ÷ " + full + " full-time teachers";
    board.append(summary);
    for (const [name, headers, data] of reports) {
      const panel = el("section"),
        bar = el("div", null, "toolbar"),
        grid = el("div");
      panel.setAttribute("aria-label", name);
      bar.append(el("h2", name));
      panel.append(bar, grid);
      board.append(panel);
      if (name === "Individual specialist allocation") {
        for (const group of included) {
          const details = el("details");
          details.append(
            el(
              "summary",
              group.label + " · " + group.teachers.length + " included",
            ),
            el("p", group.teachers.join(", ")),
          );
          panel.append(details);
        }
      }
      const rows = data.map((values, id) => ({ id, values }));
      const columns = headers.map((label, i) => ({
        key: "c" + i,
        label,
        pin: i === 0,
        value: (r) => r.values[i],
        excel: (r) => r.values[i],
      }));
      const table = sheet(grid, {
        key: [
          "schoolStats",
          ctx.user.email,
          plan.id,
          name,
          headers.join("|"),
        ].join(":"),
        columns,
        rows,
      });
      tables.push(table);
      bar.append(
        button("Columns", (e) => table.columnsMenu(e.currentTarget)),
        excelButtons({ name: name.slice(0, 31), rows, columns, sheet: table }),
      );
    }
  }
  update();
  return { update, destroy };
}
