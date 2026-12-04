const platforms = ["Facebook", "Instagram"];
const count = new Intl.NumberFormat("en-AU");
const shortDate = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
const asDate = value => new Date(value + "T00:00:00Z");
const dateRange = (start, end) => shortDate.format(asDate(start)) + " – " + longDate.format(asDate(end));
const number = value => Number.isFinite(value) ? count.format(value) : "—";
const percentage = value => Number.isFinite(value) ? value.toFixed(2) + "%" : "—";
const signed = value => Number.isFinite(value) ? (value > 0 ? "+" : value < 0 ? "−" : "") + count.format(Math.abs(value)) : "—";
const rate = stats => stats?.views > 0 && Number.isFinite(stats.engagement) ? 100 * stats.engagement / stats.views : null;

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

function safeUrl(value, kind, platform) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    const hosts = kind === "thumbnail" ? ["fbcdn.net", "cdninstagram.com", "fbsbx.com", "supabase.co"] :
      platform === "Facebook" ? ["facebook.com", "fb.com"] : ["instagram.com"];
    return hosts.some(host => url.hostname === host || url.hostname.endsWith("." + host)) ? url.href : null;
  } catch {
    return null;
  }
}

function postCard(post, platform) {
  const permalink = safeUrl(post.url, "post", platform);
  const card = element("li", "analytics-post");
  const visual = element("div", "analytics-post-media");
  const suppliedThumbnail = safeUrl(post.thumbnail, "thumbnail", platform);
  const thumbnail = typeof post.thumbnailData === "string" &&
    /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(post.thumbnailData) ? post.thumbnailData : suppliedThumbnail;
  const fallback = element("span", null, post.format || "Post");
  visual.append(fallback);
  if (thumbnail) {
    const image = element("img");
    image.alt = "";
    image.loading = "lazy";
    image.referrerPolicy = "no-referrer";
    image.addEventListener("error", () => image.remove(), { once: true });
    image.src = thumbnail;
    visual.append(image);
  }
  const body = element("div", "analytics-post-body");
  const title = element(permalink ? "a" : "strong", "analytics-post-title", post.title || platform + " post");
  if (permalink) {
    title.href = permalink;
    title.target = "_blank";
    title.rel = "noopener noreferrer";
  }
  const figures = [];
  if (Number.isFinite(post.views)) figures.push(number(post.views) + " views");
  if (Number.isFinite(post.engagement)) figures.push(number(post.engagement) + " interactions");
  body.append(element("p", "analytics-meta", shortDate.format(asDate(post.date))), title,
    element("p", "analytics-post-figures", figures.join(" · ") || "Metrics unavailable"));
  card.append(visual, body);
  return card;
}

function trendValue(stats, metric) {
  return metric === "rate" ? rate(stats) : stats?.[metric];
}

function drawTrend(canvas, rows, visible, metric) {
  const width = canvas.clientWidth;
  if (width < 1 || !rows.length) return;
  const height = 235;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  const context = canvas.getContext("2d");
  context.scale(scale, scale);
  const left = 46, right = width - 16, top = 14, bottom = height - 29;
  const max = Math.max(0, ...rows.flatMap(row => visible.map(platform => trendValue(row.metrics[platform], metric))).filter(Number.isFinite));
  const step = max ? 10 ** Math.floor(Math.log10(max)) : 1;
  const ceiling = Math.ceil((max || 1) / step) * step;
  const first = asDate(rows[0].date).getTime();
  const last = asDate(rows.at(-1).date).getTime();
  const x = index => last === first ? (left + right) / 2 : left + (right - left) * (asDate(rows[index].date).getTime() - first) / (last - first);
  const y = value => bottom - (bottom - top) * value / ceiling;
  const compact = new Intl.NumberFormat("en-AU", { notation: "compact", maximumFractionDigits: 1 });
  context.font = "12px Helvetica, Arial, sans-serif";
  context.fillStyle = "#735a5a";
  context.strokeStyle = "#e1d5ce";
  context.textAlign = "right";
  for (let tick = 0; tick <= 4; tick++) {
    const value = ceiling * tick / 4;
    const line = y(value);
    context.beginPath();
    context.moveTo(left, line);
    context.lineTo(right, line);
    context.stroke();
    context.fillText(compact.format(value) + (metric === "rate" ? "%" : ""), left - 7, line + 4);
  }
  for (const platform of visible) {
    context.strokeStyle = context.fillStyle = platform === "Facebook" ? "#773f50" : "#39706a";
    context.lineWidth = 2;
    let previous = null;
    rows.forEach((row, index) => {
      const value = trendValue(row.metrics[platform], metric);
      if (!Number.isFinite(value)) {
        previous = null;
        return;
      }
      const point = [x(index), y(value)];
      if (previous && asDate(row.date) - asDate(rows[index - 1].date) <= (row.weekly ? 7 : 31) * 86400000) {
        context.beginPath();
        context.moveTo(...previous);
        context.lineTo(...point);
        context.stroke();
      }
      context.beginPath();
      context.arc(...point, 3, 0, Math.PI * 2);
      context.fill();
      previous = point;
    });
  }
  context.textAlign = "center";
  context.fillStyle = "#735a5a";
  const labelStep = Math.max(1, Math.ceil(rows.length / Math.max(2, Math.floor(width / 82))));
  let previousLabel = -Infinity;
  rows.forEach((row, index) => {
    if (index % labelStep !== 0 || x(index) - previousLabel < 53) return;
    context.fillText(row.label, x(index), height - 8);
    previousLabel = x(index);
  });
}

export function createClientAnalytics({ supabase, client }) {
  const panel = element("section", "analytics-panel");
  panel.id = "analytics-panel";
  panel.hidden = true;
  panel.innerHTML = `
    <header class="analytics-header">
      <div><h2>Analytics</h2><p class="analytics-meta" data-coverage></p></div>
      <div class="analytics-filters">
        <label>Reporting period<select data-period disabled></select></label>
        <label>Platform<select data-platform><option>Both platforms</option><option>Facebook</option><option>Instagram</option></select></label>
      </div>
    </header>
    <p class="analytics-status" role="status">Loading Liven analytics…</p>
    <button class="analytics-retry" type="button" hidden>Retry</button>
    <div data-dashboard hidden>
      <section class="analytics-section" aria-labelledby="analytics-top-title">
        <div class="analytics-section-heading"><div><h3 id="analytics-top-title">Top posts</h3><p class="analytics-meta" data-ranking></p></div>
          <label>Rank by<select data-sort><option value="views">Views</option><option value="engagement">Engagement</option></select></label>
        </div>
        <div class="analytics-posts" data-posts></div>
      </section>
      <section class="analytics-section" aria-labelledby="analytics-performance-title">
        <div class="analytics-section-heading"><h3 id="analytics-performance-title">Performance</h3></div>
        <div class="analytics-metrics" data-metrics></div>
        <p class="analytics-meta analytics-method" data-method></p>
      </section>
      <section class="analytics-section" aria-labelledby="analytics-trend-title">
        <div class="analytics-section-heading"><div><h3 id="analytics-trend-title">Performance over time</h3><p class="analytics-meta" data-trend-note></p></div>
          <label>Metric<select data-metric></select></label>
        </div>
        <div class="analytics-legend" data-legend></div>
        <canvas class="analytics-chart" aria-hidden="true"></canvas>
        <p class="analytics-meta" data-empty-trend hidden>No figures are available for this metric.</p>
        <details class="analytics-trend-data"><summary>View trend data</summary><div data-trend-table></div></details>
      </section>
      <section class="analytics-section" data-findings hidden aria-labelledby="analytics-audit-title">
        <div class="analytics-section-heading"><div><h3 id="analytics-audit-title">From the 2026 audit</h3><p class="analytics-meta">1 March – 11 November 2026</p></div></div>
        <div class="analytics-findings"></div>
      </section>
    </div>`;
  const find = selector => panel.querySelector(selector);
  const period = find("[data-period]");
  const filter = find("[data-platform]");
  const sort = find("[data-sort]");
  const metric = find("[data-metric]");
  const canvas = find("canvas");
  const status = find(".analytics-status");
  const retry = find(".analytics-retry");
  let audit;
  let weeklies = [];
  let periods = [];
  let loading = false;
  let loaded = false;
  let chart;

  function renderPosts(selection, visible) {
    find("[data-ranking]").textContent = selection.data.rankingNote || "Lifetime figures for posts published in the selected period.";
    const list = find("[data-posts]");
    list.replaceChildren();
    for (const platform of visible) {
      const column = element("div", "analytics-post-column");
      const posts = (selection.data.posts?.[platform] || audit?.data.posts?.[platform] || [])
        .filter(post => post.date >= selection.start && post.date <= selection.end && Number.isFinite(post[sort.value]))
        .sort((a, b) => b[sort.value] - a[sort.value] || b.date.localeCompare(a.date))
        .slice(0, 3);
      column.append(element("h4", "analytics-platform", platform));
      if (posts.length) {
        const ordered = element("ol");
        ordered.append(...posts.map(post => postCard(post, platform)));
        column.append(ordered);
      } else {
        column.append(element("p", "analytics-meta", "No ranked posts for this period."));
      }
      list.append(column);
    }
  }

  function renderMetrics(selection, visible) {
    const group = find("[data-metrics]");
    group.replaceChildren();
    for (const platform of visible) {
      const stats = selection.data.metrics?.[platform] || {};
      const previous = selection.previous?.metrics?.[platform];
      const followersNote = stats.followerDate ? "Snapshot " + shortDate.format(asDate(stats.followerDate)) : "";
      const followerChange = stats.followerChange ?? (
        Number.isFinite(stats.followers) && Number.isFinite(previous?.followers) ? stats.followers - previous.followers : null
      );
      const difference = key => Number.isFinite(stats[key]) && Number.isFinite(previous?.[key]) ? signed(stats[key] - previous[key]) + " vs previous week" : "";
      const previousRate = rate(previous);
      const rateChange = Number.isFinite(rate(stats)) && Number.isFinite(previousRate) ?
        new Intl.NumberFormat("en-AU", { signDisplay: "exceptZero", maximumFractionDigits: 2 }).format(rate(stats) - previousRate) + " pp vs previous week" : "";
      const items = [
        ["Views", number(stats.views), difference("views") || (Number.isFinite(stats.organicViews) ? number(stats.organicViews) + " organic" : "")],
        ["Engagement", number(stats.engagement), difference("engagement")],
        ["Engagement rate", percentage(rate(stats)), rateChange || "Interactions ÷ views"],
        ["Followers", number(stats.followers), [followersNote, Number.isFinite(followerChange) ? signed(followerChange) + " net" : "", Number.isFinite(stats.follows) ? number(stats.follows) + " new follows" : ""].filter(Boolean).join(" · ")]
      ];
      const block = element("div", "analytics-metric-block");
      const values = element("dl", "analytics-kpis");
      for (const [label, value, detail] of items) {
        const tile = element("div");
        tile.append(element("dt", null, label), element("dd", null, value));
        if (detail) tile.append(element("dd", "analytics-kpi-detail", detail));
        values.append(tile);
      }
      block.append(element("h4", "analytics-platform", platform), values);
      group.append(block);
    }
    find("[data-method]").textContent = selection.data.method || "Meta Business Suite content interactions divided by views. A dash indicates an unavailable figure.";
  }

  function renderTrend(selection, visible) {
    const weekly = selection.kind === "weekly";
    const backfill = selection.kind === "backfill";
    const options = [["views", "Views"], ["engagement", "Engagement"], ["rate", "Engagement rate"]];
    if (weekly) options.push(["followers", "Follower totals"]);
    else options.push(["organicViews", "Organic views"], ...(backfill ? [] : [["follows", "New follows"]]));
    const previousMetric = metric.value;
    metric.replaceChildren(...options.map(([key, label]) => new Option(label, key)));
    if (options.some(([key]) => key === previousMetric)) metric.value = previousMetric;
    const rows = weekly ? weeklies.filter(row => row.period_end <= selection.end).slice(-12).map(row => ({
      date: row.period_end, label: shortDate.format(asDate(row.period_end)), metrics: row.data.metrics || {}, weekly: true
    })) : backfill ? (selection.data.daily || []).map(row => ({
      date: row.date, label: shortDate.format(asDate(row.date)), metrics: row.metrics
    })) : (audit?.data.months || []).map(row => ({
      date: row.start, label: new Intl.DateTimeFormat("en-AU", { month: "short", timeZone: "UTC" }).format(asDate(row.start)),
      metrics: row.metrics
    }));
    find("[data-trend-note]").textContent = weekly ? "Weekly reports through the selected period." :
      backfill ? "Daily results for this one-off backfill." : "Monthly audit results. November covers 1–11 November.";
    find("[data-legend]").replaceChildren(...visible.map(platform => element("span", "analytics-series analytics-series-" + platform.toLowerCase(), platform)));
    const hasValues = rows.some(row => visible.some(platform => Number.isFinite(trendValue(row.metrics[platform], metric.value))));
    canvas.hidden = !hasValues;
    find("[data-empty-trend]").hidden = hasValues;
    find(".analytics-trend-data").hidden = !hasValues;
    chart = { rows, visible, metric: metric.value };
    if (hasValues) drawTrend(canvas, rows, visible, metric.value);
    const table = element("table");
    const head = table.createTHead().insertRow();
    for (const label of ["Period", ...visible]) head.append(element("th", null, label));
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      tr.append(element("th", null, row.label));
      for (const platform of visible) tr.insertCell().textContent = (metric.value === "rate" ? percentage : number)(trendValue(row.metrics[platform], metric.value));
    }
    find("[data-trend-table]").replaceChildren(table);
  }

  function render() {
    const selection = periods[Number(period.value)];
    if (!selection) return;
    const visible = filter.selectedIndex === 0 ? platforms : [filter.value];
    renderPosts(selection, visible);
    renderMetrics(selection, visible);
    renderTrend(selection, visible);
    const findings = find("[data-findings]");
    const insights = audit?.data.findings || [];
    findings.hidden = !insights.length || selection.kind !== "audit";
    find(".analytics-findings").replaceChildren(...insights.map(({ title, copy }) => {
      const article = element("article");
      article.append(element("h4", null, title), element("p", null, copy));
      return article;
    }));
  }

  async function load() {
    if (loading || loaded) {
      if (loaded && chart) drawTrend(canvas, chart.rows, chart.visible, chart.metric);
      return;
    }
    loading = true;
    retry.hidden = true;
    status.textContent = "Loading Liven analytics…";
    try {
      const { data, error } = await supabase.from("client_analytics_reports")
        .select("kind,period_start,period_end,data").eq("client", client)
        .order("kind").order("period_start", { ascending: false });
      if (error) throw error;
      audit = data.find(row => row.kind === "audit");
      weeklies = data.filter(row => row.kind === "weekly").reverse();
      periods = weeklies.map((row, index) => {
        const previous = weeklies[index - 1];
        const isAdjacent = previous && asDate(row.period_start) - asDate(previous.period_end) === 86400000;
        return { kind: "weekly", start: row.period_start, end: row.period_end, data: row.data,
          previous: row.data.previous || (isAdjacent ? previous.data : null), label: dateRange(row.period_start, row.period_end) };
      });
      for (const row of data.filter(report => report.kind === "backfill")) {
        periods.push({ kind: "backfill", start: row.period_start, end: row.period_end, data: row.data,
          label: "Backfill · " + dateRange(row.period_start, row.period_end) });
      }
      periods.sort((a, b) => b.end.localeCompare(a.end));
      if (audit) {
        periods.push({ kind: "audit", start: audit.period_start, end: audit.period_end, data: audit.data,
          label: "2026 audit · " + dateRange(audit.period_start, audit.period_end) });
        for (const month of audit.data.months || []) {
          periods.push({ kind: "audit", start: month.start, end: month.end, data: { ...audit.data, metrics: month.metrics, method: audit.data.monthMethod },
            label: monthName.format(asDate(month.start)) + (month.end === audit.period_end ? " (partial)" : "") });
        }
      }
      if (!periods.length) {
        status.textContent = "No analytics reports are available yet.";
        retry.hidden = false;
        return;
      }
      find("[data-coverage]").textContent = [
        audit ? "Audit coverage " + dateRange(audit.period_start, audit.period_end) : "",
        periods[0].kind === "weekly" ? "Latest weekly report through " + longDate.format(asDate(periods[0].end)) :
          periods[0].kind === "backfill" ? "Backfill through " + longDate.format(asDate(periods[0].end)) : ""
      ].filter(Boolean).join(" · ");
      period.replaceChildren(...periods.map((item, index) => new Option(item.label, String(index))));
      period.disabled = false;
      find("[data-dashboard]").hidden = false;
      render();
      status.hidden = true;
      loaded = true;
    } catch (error) {
      console.error("Could not load analytics", error);
      find("[data-dashboard]").hidden = true;
      period.disabled = true;
      status.textContent = "Could not load analytics. Try again.";
      retry.hidden = false;
    } finally {
      loading = false;
    }
  }
  period.onchange = filter.onchange = sort.onchange = metric.onchange = render;
  retry.onclick = load;
  new ResizeObserver(() => {
    if (chart && !canvas.hidden && !panel.hidden) drawTrend(canvas, chart.rows, chart.visible, chart.metric);
  }).observe(canvas);
  return { panel, load };
}
