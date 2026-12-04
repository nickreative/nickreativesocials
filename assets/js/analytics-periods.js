export const platforms = ["Facebook", "Instagram"];

const additiveMetrics = ["views", "engagement", "organicViews", "follows"];
const dayMillis = 86400000;
const shortDate = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });

const dateAt = value => new Date(value + "T00:00:00Z");
const iso = date => date.toISOString().slice(0, 10);

export function dateRange(start, end) {
  return (start.slice(0, 4) === end.slice(0, 4) ? shortDate : longDate).format(dateAt(start)) +
    " – " + longDate.format(dateAt(end));
}

function daysBetween(start, end) {
  const result = [];
  for (let time = dateAt(start).getTime(), last = dateAt(end).getTime(); time <= last; time += dayMillis) {
    result.push(iso(new Date(time)));
  }
  return result;
}

function monthEnd(month) {
  const start = dateAt(month + "-01");
  return iso(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)));
}

function aggregate(units, snapshots) {
  return Object.fromEntries(platforms.map(platform => {
    const metrics = {};
    for (const key of additiveMetrics) {
      const values = units.map(unit => unit.metrics?.[platform]?.[key]).filter(Number.isFinite);
      if (values.length) metrics[key] = values.reduce((sum, value) => sum + value, 0);
    }
    const snapshot = snapshots.filter(item => item.platform === platform).at(-1);
    if (snapshot) {
      metrics.followers = snapshot.followers;
      metrics.followerDate = snapshot.date;
    }
    return [platform, metrics];
  }));
}

export function createReportingPeriods(reports) {
  const ordered = [...reports].sort((a, b) => a.period_end.localeCompare(b.period_end));
  const audit = ordered.find(row => row.kind === "audit");
  const start = ordered.map(row => row.period_start).sort()[0];
  const end = ordered.at(-1)?.period_end;
  if (!start || !end) return { periods: [], months: [], findings: [] };

  const units = [];
  const covered = new Set();
  const unsplit = [];
  const addUnit = (start, end, metrics) => {
    const dates = daysBetween(start, end);
    if (!dates.length || dates.some(date => covered.has(date))) return false;
    units.push({ start, end, metrics });
    dates.forEach(date => covered.add(date));
    return true;
  };

  // Historical audit totals are already grouped by calendar month.
  for (const month of audit?.data.months || []) addUnit(month.start, month.end, month.metrics);

  for (const report of ordered.filter(row => row.kind !== "audit")) {
    const { period_start: first, period_end: last, data } = report;
    const daily = (data.daily || []).filter(row => row.date >= first && row.date <= last && row.metrics);
    const dates = daysBetween(first, last);
    const noOverlap = dates.every(date => !covered.has(date));
    const singleMonth = first.slice(0, 7) === last.slice(0, 7);
    if (noOverlap && singleMonth && data.metrics) {
      addUnit(first, last, data.metrics);
      continue;
    }
    for (const day of daily) addUnit(day.date, day.date, day.metrics);
    // Keep indivisible totals for the full range only. Never prorate or double-count a week.
    if (!daily.length && noOverlap && !singleMonth) {
      unsplit.push({ start: first, end: last, metrics: data.metrics });
      dates.forEach(date => covered.add(date));
    }
  }

  const posts = Object.fromEntries(platforms.map(platform => [platform, []]));
  const snapshots = [];
  for (const platform of platforms) {
    const unique = new Map();
    for (const report of ordered) {
      const stats = report.data.metrics?.[platform];
      if (Number.isFinite(stats?.followers) && stats.followerDate) {
        snapshots.push({ platform, date: stats.followerDate, followers: stats.followers });
      }
      for (const post of report.data.posts?.[platform] || []) {
        const key = post.url?.replace(/[?&](fbclid|igsh)=[^&#]+/g, "").replace(/\/$/, "") ||
          [post.date, post.title].join("|");
        const prior = unique.get(key);
        unique.set(key, { ...prior, ...post,
          thumbnail: post.thumbnail || prior?.thumbnail,
          thumbnailData: post.thumbnailData || prior?.thumbnailData });
      }
    }
    posts[platform] = [...unique.values()];
  }
  snapshots.sort((a, b) => a.date.localeCompare(b.date));

  const monthKeys = [...new Set(daysBetween(start, end).map(date => date.slice(0, 7)))];
  const months = monthKeys.map(key => {
    const first = key + "-01";
    const last = monthEnd(key);
    const monthUnits = units.filter(unit => unit.start >= first && unit.end <= last);
    const knownDates = monthUnits.flatMap(unit => daysBetween(unit.start, unit.end));
    const datesWithData = new Set(knownDates);
    const through = knownDates.sort().at(-1) || first;
    const complete = datesWithData.size === daysBetween(first, last).length;
    const continuous = datesWithData.size === daysBetween(first, through).length && datesWithData.has(first);
    const followerCutoff = iso(new Date(dateAt(through).getTime() + dayMillis));
    const monthSnapshots = snapshots.filter(item => item.date >= first && item.date <= followerCutoff);
    const flags = [];
    if (!complete && knownDates.length) flags.push("Data through " + longDate.format(dateAt(through)) + ".");
    if (!continuous) flags.push(knownDates.length ? "Some dates have no allocatable data." : "No figures are available for this month yet.");
    if (unsplit.some(unit => unit.start <= last && unit.end >= first)) flags.push("A cross-month report without daily figures is included only in the full period.");
    return {
      kind: "month", start: first, end: last < end ? last : end,
      label: monthName.format(dateAt(first)) + (complete ? "" : continuous ? " (to date)" : " (partial)"),
      data: { metrics: aggregate(monthUnits, monthSnapshots), posts },
      note: flags.join(" ")
    };
  });

  const full = {
    kind: "full", start, end, label: "Full reporting period",
    data: { metrics: aggregate([...units, ...unsplit], snapshots), posts },
    note: covered.size < daysBetween(start, end).length ? "Some dates have no reported data." : ""
  };
  return { periods: [full, ...[...months].reverse()], months, findings: audit?.data.findings || [] };
}
