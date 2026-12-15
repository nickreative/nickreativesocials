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
  assert.match(periods[2].note, /only in a wider period/);
});

test("uses the latest closing snapshot for a quarter without carrying it into the next month", () => {
  const { periods, quarters } = createReportingPeriods([
    row("audit", "2026-07-01", "2026-09-30", {
      months: [
        { start: "2026-07-01", end: "2026-07-31", metrics: stats(100) },
        { start: "2026-08-01", end: "2026-08-31", metrics: stats(200) },
        { start: "2026-09-01", end: "2026-09-30", metrics: stats(300) }
      ],
      metrics: { Facebook: { followers: 100, followerDate: "2026-10-01" } }
    }),
    row("weekly", "2026-10-01", "2026-10-07", { metrics: stats(70) })
  ]);
  assert.deepEqual(quarters.map(period => period.label), ["Q3 2026", "Q4 2026 (to date)"]);
  assert.deepEqual(quarters.map(period => period.data.metrics.Facebook.views), [600, 70]);
  assert.equal(quarters[0].data.metrics.Facebook.followers, 100);
  assert.equal(quarters[0].data.metrics.Facebook.followerDate, "2026-10-01");
  assert.equal(periods[1].data.metrics.Facebook.followers, undefined);
});

test("includes unsplit weeks only in quarters that contain the entire week", () => {
  const { quarters, months, periods } = createReportingPeriods([
    row("weekly", "2026-07-29", "2026-08-04", { metrics: stats(70) }),
    row("weekly", "2026-09-28", "2026-10-04", { metrics: stats(140) })
  ]);
  assert.equal(periods[0].data.metrics.Facebook.views, 210);
  assert.deepEqual(quarters.map(period => period.data.metrics.Facebook.views), [70, undefined]);
  assert.ok(months.every(period => period.data.metrics.Facebook.views === undefined));
});

test("compares post medians within each period using the appropriate platform metric", () => {
  const post = (date, id, views, organicViews) => ({ date, url: "https://example.com/" + id, views, organicViews });
  const { months, quarters } = createReportingPeriods([
    row("audit", "2026-09-01", "2026-11-01", {
      months: [{ start: "2026-09-01", end: "2026-09-30", metrics: { Facebook: { organicViews: 900 } } }],
      posts: {
        Facebook: [post("2026-09-10", "a", 20, 0), post("2026-09-11", "b", 900), post("2026-11-01", "c", 100, 10)],
        Instagram: [post("2026-09-10", "d", 120), post("2026-11-01", "e", 200)]
      }
    }),
    row("weekly", "2026-11-01", "2026-11-07", {
      daily: [{ date: "2026-11-01", metrics: { Facebook: { organicViews: 300 } } }],
      posts: {
        Facebook: [post("2026-11-01", "c", 120), post("2026-11-02", "f", 50, 11)],
        Instagram: [post("2026-11-02", "g", 50)]
      }
    }),
    row("weekly", "2026-12-01", "2026-12-07", {
      posts: { Facebook: [post("2026-12-01", "h", 200, 100)] }
    })
  ]);
  const [september, october, november, december] = months;
  assert.equal(september.data.metrics.Facebook.medianPostViews, 0);
  assert.equal(september.data.metrics.Facebook.viewSamplePosts, 1);
  assert.equal(october.data.metrics.Facebook.medianPostViews, undefined);
  assert.equal(november.data.metrics.Facebook.medianPostViews, 10.5);
  assert.equal(november.data.metrics.Facebook.viewSamplePosts, 2);
  assert.equal(november.data.metrics.Instagram.medianPostViews, 125);
  assert.equal(december.data.metrics.Instagram.medianPostViews, undefined);
  assert.equal(quarters[1].data.metrics.Facebook.medianPostViews, 11);
  assert.equal(quarters[1].data.metrics.Facebook.viewSamplePosts, 3);
});
