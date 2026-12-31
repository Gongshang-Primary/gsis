import { math } from './math.js';
import { pd, isDevelopment, developmentGroups, placedGroup } from './development.js';
export { pd };
import { effectiveOffload } from "./offloads.js";
import { allowed, classRows, ftSubject, tgLoad } from "./ip-policy.js";
import { canDeploy, groupIds, ids, shortName } from "./teacher-policy.js";
import { dutyTotals } from "./safety-policy.js";
import { sheet } from "./table.js";
import { excelExport } from "./excel.js";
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
const partTime = /^(4\/5|PTES|PART.TIME)/;
const supplementary = /^(UT|FAJT|CAJT|SRE)$/;
function profile(t, plan) {
  const membership = groupIds(t, plan);
  const groups = plan.groups.filter((g) => membership.has(g.id));
  const titles = plan.appointments
    .filter((a) => ids(t.appointmentId).includes(a.id))
    .map(code);
  const tags = groups.map(code);

  const part = tags.some((x) => partTime.test(x));
  const excluded = tags.some((x) => supplementary.test(x));
  const leadership =
    tags.includes("SL") ||
    titles.some((title) =>
      /^(P|VP|SENO|SNR SENO|COUNSELLOR|SC)$|^VP\(|SCHOOL COUNSELLOR/.test(
        title,
      ),
    );
  return {
    t,
    part,
    excluded,
    leadership,
    full: !excluded && !leadership,
    hod: tags.includes("HOD") || titles.some((title) => /^HOD\b/.test(title)),
    junior:
      tags.some((x) => /^JNR KP/.test(x)) ||
      titles.some((title) => /^(SH|LH|AYH)\b/.test(title)),
    specialists: [],
    actual: 0,
    pd: 0,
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
export function benchmark(demand, retainedPercent, cap = Infinity) {
  return demand == null ? null : Math.min(cap, (retainedPercent * demand) / 100);
}
function occupancy(staff, demand) {
  const actual = staff.map((p) => p.occupancy);
  if (!staff.length) return ["", "", "", "", "", 0];
  const benchmarks = staff.map((p) =>
    benchmark(demand, p.retainedPercent, p.cap),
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
  const development = developmentGroups(plan);
  const subjects = plan.subjects.filter((s) => !pd(s) || !isDevelopment(plan, s));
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
    for (const s of plan.subjects) {
      const ids = allocations.get(key(row.id, s.id)) || [];
      if (!ids.length && pd(s)) continue;
      const assigned = ids.length ? ids.filter(id => !placedGroup(development.get(id)?.groups, s, row)) : ids;
      if (ids.length && !assigned.length) continue;
      if (
        !assigned.length &&
        (row.classId ? !allowed(plan, row, s) : row.subjectId !== s.id)
      )
        continue;
      const raw = row.referenceLevel
        ? tgLoad(plan, [row.referenceLevel], s.id)
        : (!row.classId && row.weeklyPeriods) || tgLoad(plan, scope, s.id);
      const periods = Number(raw) || 0;
      if (!periods) continue;
      const devt = isDevelopment(plan, s);
      if (!devt) {
        const teacherPeriods = periods * Math.max(1, assigned.length);
        planned += teacherPeriods;
        cells.get(s.id).push({ level, periods, teacherPeriods });
      }
      for (const id of assigned) {
        const p = people.get(id);
        if (!p) continue;
        if (devt) p.pd += periods;
        else {
          matrix.get(s.id)[level] += periods;
          p.actual += periods;
        }
        if (!devt && (ftSubject(s) || code(s) === "FORM")) p.form += periods;
        p.periods.set(s.id, (p.periods.get(s.id) || 0) + periods);
      }
    }
  }
  for (const p of staff) {
    const groups = development.get(p.t.id);
    p.teams = groups?.groups || [];
    p.groupPeriods = groups?.periods ?? 0;
    p.pd += p.groupPeriods;
    p.actual += groups?.other ?? 0;
    planned += groups?.other ?? 0;
    p.occupancy = p.actual + p.pd;
  }
  const actual = sum(staff.map((p) => p.actual)),
    full = staff.filter((p) => p.full).length;
  const demand = full ? planned / full : null;
  for (const p of staff) {
    p.factors = [];
    const rule = effectiveOffload(plan, p.t, p.periods, p.factors);
    p.customOffload = rule.custom;
    p.retainedPercent = 100 - rule.percent;
    p.cap = rule.cap ?? Infinity;
  }
  const category = (s) => plan.specifics?.[s.id]?.staffDevt ? "Staff Devt" :
    ftSubject(s) || code(s) === "FORM"
      ? "Form"
      : (plan.specifics?.[s.id]?.teaching ?? !pd(s)) === false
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
  const families = new Map();
  const specialistGaps = [];
  for (const s of subjects) {
    const setting = plan.specifics?.[s.id];
    const family = setting?.family?.trim();
    if (!setting?.specialist && !family) continue;
    const key = family ? "family:" + family.toLowerCase() : "subject:" + s.id;
    if (!families.has(key))
      families.set(key, { label: family || shortName(s), members: [] });
    families.get(key).members.push(s.id);
  }
  for (const { label, members } of families.values()) {
    const tags = members.filter((id) => plan.specifics?.[id]?.specialist);
    if (!tags.length) continue;
    const selected = staff.filter((p) =>
      tags.some((id) => ids(p.t.subjectIds).includes(id)),
    );
    const periods = (p) => sum(members.map((id) => p.periods.get(id) || 0));
    const core = selected.filter((p) => periods(p) > 0);
    included.push({
      label,
      teachers: core.map((p) => p.t.ttbName + " (" + periods(p) + ")"),
    });

    const total = sum(core.map(periods)),
      avg = core.length ? total / core.length : null;
    for (const id of tags) specialistAverages.set(id, round(avg));
    const list = members.flatMap((id) => cells.get(id));
    if (!core.length && list.length) specialistGaps.push(label);
    averages.push([
      label,
      total,
      core.length,
      avg === null ? "N/A" : round(avg),
      !core.length && list.length ? "Staffing gap" : "",
    ]);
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
      sum(list.map((c) => c.teacherPeriods)),
      core.length,
      avg === null ? "N/A" : round(avg),
    ]);
    for (const p of selected) {
      p.specialists.push({
        label,
        periods: periods(p),
        average: avg === null ? "N/A" : round(avg),
      });
      individual.push([
        p.t.ttbName,
        label,
        periods(p),
        avg === null ? "N/A" : round(avg),
        avg ? round((100 * periods(p)) / avg) + "%" : "",
      ]);
    }
    groups.push([label, core]);
  }
  const columns = groups.map(([, list]) => occupancy(list, demand));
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
    specialistGaps,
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
          "Status",
        ],
        averages,
      ],
      [
        "Subject specific load",
        ["Subject", ...shown, "Timetable periods", "Planned teacher periods", "Teachers", "Specialist average"],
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

export function demandExplanation(planned, full, demand) {
  const summary = el('span');
  if (demand == null) {
    summary.textContent = 'Demand unavailable because there are no eligible teachers.';
    return summary;
  }
  summary.append('Demand (planned periods per eligible teacher) ');
  const formula = el('span');
  formula.title = 'Planned weekly periods divided by the number of eligible teachers.';
  formula.innerHTML = math(planned + ' ÷ ' + full + ' = ' + Number(demand.toFixed(4)));
  summary.append(formula);
  return summary;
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
    const key = plan.id + ":" + plan.revision;
    if (version === key) return;
    version = key;
    destroy();
    const { planned, actual, full, demand, reports, included } =
      schoolReport(plan);
    const summary = el("dl");
    for (const [label, value] of [
      ["Planned man-periods", planned],
      ["Actual assigned periods", actual],
      ["Uncovered periods", Math.max(0, planned - actual)],
      ["Full-time teachers", full],
      ["Schoolwide demand", demand == null ? "N/A" : round(demand)],
    ]) {
      const item = el("div");
      item.append(el("dt", label), el("dd", String(value)));
      summary.append(item);
    }
    summary.children[0].title =
      "Weekly periods per assigned teacher, counting one teacher for unfilled classes or groups, plus all safety slots. Excludes PD.";
    summary.children[1].title =
      "Assigned IP periods including Form, plus filled safety slots. Excludes PD.";
    summary.children[2].title =
      "Planned man periods less actual assignments, minimum zero. This total does not locate individual vacancies.";
    summary.children[3].title =
      "Each eligible Deploy teacher including 4/5 counts once, even with no assignments. Excludes school leaders, SENOs, counsellors, UT, FAJT, CAJT and SRE.";
    summary.lastChild.title = 'Divide planned weekly periods by the number of eligible teachers.';
    board.append(summary, demandExplanation(planned, full, demand));
    if (demand != null) {
      const target = el('p', 'The retained percentage is the share left after offload. The target is the expected weekly load, limited by any cap. Occupancy includes professional development (PD). ');
      const formula = el('span');
      formula.innerHTML = math('Target = min(Cap, Demand × Retained %)');
      target.append(formula);
      board.append(target);
    }
    for (const [name, headers, data] of reports) {
      const panel = el("section"),
        bar = el("div", null, "toolbar"),
        grid = el("div");
      panel.setAttribute("aria-label", name);
      bar.append(el("h2", name));
      panel.append(bar, grid);
      board.append(panel);
      if (name === 'Subject specific load')
        panel.append(el('p', 'Each product gives the number of classes or groups times their weekly periods.'));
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
      const help = name === "Subject specific load" ? {
        "Timetable periods": "Each class or teaching group counts once, including groups shared across levels.",
        "Planned teacher periods": "Count each assigned teacher, or one teacher if unfilled. Used for schoolwide demand.",
        "Teachers": "Teachers with a matching manual specialist tag and matching assignments.",
      } : {};
      const columns = headers.map((label, i) => ({
        key: "c" + i,
        label,
        pin: i === 0,
        tooltip: Object.hasOwn(help, label) ? help[label] : undefined,
        value: (r) => r.values[i],
        excel: (r) => r.values[i],
        ...(name === 'Subject specific load' && i > 0 && i < headers.length - 4 && {
          render(r) {
            const value = r.values[i];
            if (!value) return '';
            const display = el('span');
            display.innerHTML = math(value);
            return display;
          },
        }),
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
        excelExport({ name: name.slice(0, 31), rows, columns, sheet: table }),
      );
    }
  }
  update();
  return { update, destroy };
}
