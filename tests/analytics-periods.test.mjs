import assert from "node:assert/strict";
import test from "node:test";
import { createReportingPeriods } from "../assets/js/analytics-periods.js";

const stats = views => ({ Facebook: { views, engagement: views / 10 } });
const daily = (date, views) => ({ date, metrics: stats(views) });
const row = (kind, period_start, period_end, data) => ({ kind, period_start, period_end, data });

test("joins consecutive sources into months and counts the shared audit day once", () => {
  const audit = row("audit", "2026-11-01", "2026-11-11", {
    months: [{ start: "2026-11-01", end: "2026-11-11", metrics: stats(110) }],
    metrics: { Facebook: { followers: 80, followerDate: "2026-11-12" } }
  });
  const report = row("backfill", "2026-11-11", "2026-12-03", {
    daily: Array.from({ length: 23 }, (_, index) =>
      daily(new Date(Date.UTC(2026, 10, 11 + index)).toISOString().slice(0, 10), 10)),
    metrics: { Facebook: { followers: 95, followerDate: "2026-12-04" } }
  });
  const { periods } = createReportingPeriods([report, audit]);
  const [full, december, november] = periods;
  assert.deepEqual(periods.map(period => period.label), [
    "Full reporting period", "December 2026 (to date)", "November 2026"
  ]);
  assert.deepEqual([full.start, full.end], ["2026-11-01", "2026-12-03"]);
  assert.deepEqual([full, december, november].map(period => period.data.metrics.Facebook.views), [330, 30, 300]);
  assert.deepEqual([full, december, november].map(period => period.data.metrics.Facebook.followers), [95, 95, 80]);
});

test("splits a weekly report at month and year boundaries using the recorded days", () => {
  const { periods } = createReportingPeriods([row("weekly", "2026-12-29", "2027-01-04", {
    metrics: stats(70),
    daily: [
      ...[29, 30, 31].map(day => daily("2026-12-" + day, 10)),
      ...[1, 2, 3, 4].map(day => daily("2027-01-0" + day, 10))
    ]
  })]);
  const [full, january, december] = periods;
  assert.deepEqual([full, january, december].map(period => period.data.metrics.Facebook.views), [70, 40, 30]);
  assert.match(january.label, /to date/);
  assert.match(december.label, /partial/);
});

test("keeps cross-month totals in the full period when daily splits are missing", () => {
  const { periods } = createReportingPeriods([row("weekly", "2026-12-29", "2027-01-04", {
    metrics: stats(70)
  })]);
  assert.equal(periods[0].data.metrics.Facebook.views, 70);
  assert.equal(periods[1].data.metrics.Facebook.views, undefined);
  assert.match(periods[2].note, /only in the full period/);
});
