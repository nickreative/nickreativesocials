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
  if (!start || !end) return { periods: [], months: [], quarters: [] };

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
  const dailyOrganicViews = Object.fromEntries(platforms.map(platform => [platform, new Map()]));
  const snapshots = [];
  for (const platform of platforms) {
    const unique = new Map();
    for (const report of ordered) {
      for (const day of report.data.daily || []) {
        const views = day.metrics?.[platform]?.organicViews;
        if (day.date >= report.period_start && day.date <= report.period_end && Number.isFinite(views)) {
          dailyOrganicViews[platform].set(day.date, views);
        }
      }
      const stats = report.data.metrics?.[platform];
      for (const [reading, periodEnd] of [[stats, report.period_end],
        ...(report.data.months || []).map(month => [month.metrics?.[platform], month.end])]) {
        if (!Number.isFinite(reading?.followers) || !reading.followerDate) continue;
        const date = reading.followerDate;
        // The next day's reading is an observation for the period that just closed.
        const nextDay = iso(new Date(dateAt(periodEnd).getTime() + dayMillis));
        snapshots.push({ platform, date, periodDate: date === nextDay ? periodEnd : date, followers: reading.followers });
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

  function calendarPeriod(kind, first, last, label, sourceUnits) {
    const periodUnits = sourceUnits.filter(unit => unit.start >= first && unit.end <= last);
    const knownDates = periodUnits.flatMap(unit => daysBetween(unit.start, unit.end)).sort();
    const through = knownDates.at(-1);
    const complete = knownDates.length === daysBetween(first, last).length;
    const continuous = through && knownDates.length === daysBetween(first, through).length;
    const periodSnapshots = snapshots.filter(item => item.periodDate >= first && item.periodDate <= through);
    const flags = [];
    if (!complete && through) flags.push("Data through " + longDate.format(dateAt(through)) + ".");
    if (!continuous) flags.push(through ? "Some dates have no allocatable data." : "No figures are available for this period.");
    if (unsplit.some(unit => unit.start <= last && unit.end >= first && !periodUnits.includes(unit))) {
      flags.push("A report crossing this period’s boundary is included only in a wider period.");
    }
    const metrics = aggregate(periodUnits, periodSnapshots);
    for (const platform of platforms) {
      const samples = [...dailyOrganicViews[platform]]
        .filter(([date]) => date >= first && date <= last)
        .map(([, views]) => views)
        .sort((a, b) => a - b);
      if (!samples.length) continue;
      const middle = Math.floor(samples.length / 2);
      metrics[platform].medianOrganicViews = (samples[Math.floor((samples.length - 1) / 2)] + samples[middle]) / 2;
      metrics[platform].organicViewSampleDays = samples.length;
    }
    return {
      kind, start: first, end: last < end ? last : end, complete,
      label: label + (complete ? "" : continuous && last > end ? " (to date)" : " (partial)"),
      data: { metrics, posts },
      note: flags.join(" ")
    };
  }

  const monthKeys = [...new Set(daysBetween(start, end).map(date => date.slice(0, 7)))];
  const months = monthKeys.map(key => {
    const first = key + "-01";
    return calendarPeriod("month", first, monthEnd(key), monthName.format(dateAt(first)), units);
  });
  const quarterStarts = new Set(monthKeys.map(key => {
    const date = dateAt(key + "-01");
    return iso(new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3, 1)));
  }));
  const quarterUnits = [...units, ...unsplit];
  const quarters = [...quarterStarts].map(first => {
    const date = dateAt(first);
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    return calendarPeriod("quarter", first, iso(new Date(Date.UTC(year, month + 3, 0))),
      "Q" + (month / 3 + 1) + " " + year, quarterUnits);
  });

  const full = {
    kind: "full", start, end, label: "Full reporting period",
    data: { metrics: aggregate([...units, ...unsplit], snapshots), posts },
    note: covered.size < daysBetween(start, end).length ? "Some dates have no reported data." : ""
  };
  return { periods: [full, ...[...months].reverse()], months, quarters };
}
