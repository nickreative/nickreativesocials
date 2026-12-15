import { createReportingPeriods, dateRange, platforms } from "./analytics-periods.js";

const count = new Intl.NumberFormat("en-AU");
const signedCount = new Intl.NumberFormat("en-AU", { signDisplay: "exceptZero", maximumFractionDigits: 1 });
const signedRate = new Intl.NumberFormat("en-AU", { signDisplay: "exceptZero", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signedPercentage = new Intl.NumberFormat("en-AU", { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });
const shortDate = new Intl.DateTimeFormat("en-AU", { day: "numeric", month: "short", timeZone: "UTC" });
const shortMonth = new Intl.DateTimeFormat("en-AU", { month: "short", year: "2-digit", timeZone: "UTC" });
const metrics = [
  ["views", "Views"], ["organicViews", "Organic views"], ["engagement", "Engagement"],
  ["rate", "Engagement rate"], ["followers", "Followers"], ["follows", "Reported new follows"]
];
const asDate = value => new Date(value + "T00:00:00Z");
const number = value => Number.isFinite(value) ? count.format(value) : "—";
const percentage = value => Number.isFinite(value) ? value.toFixed(2) + "%" : "—";
const rate = stats => stats?.views > 0 && Number.isFinite(stats.engagement) ? 100 * stats.engagement / stats.views : null;
const snapshotNote = stats => stats?.followerDate ? "Snapshot " + shortDate.format(asDate(stats.followerDate)) : "";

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

function metricValue(stats, metric) {
  return metric === "rate" ? rate(stats) : stats?.[metric];
}

function formatMetric(key, value) {
  return key === "rate" ? percentage(value) : number(value);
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
  const max = Math.max(0, ...rows.flatMap(row => visible.map(platform => metricValue(row.metrics[platform], metric))).filter(Number.isFinite));
  const step = max ? 10 ** Math.floor(Math.log10(max)) : 1;
  const ceiling = Math.ceil((max || 1) / step) * step;
  const x = index => left + (right - left) * (index + 0.5) / rows.length;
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
      const value = metricValue(row.metrics[platform], metric);
      if (!Number.isFinite(value)) {
        previous = null;
        return;
      }
      const point = [x(index), y(value)];
      if (previous) {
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
        <div class="analytics-legend" role="group" aria-label="Chart platforms" data-legend></div>
        <div class="analytics-chart-frame" data-chart-frame>
          <canvas class="analytics-chart" aria-hidden="true"></canvas>
          <div class="analytics-chart-months" role="group" aria-label="Select a month on the chart" data-chart-months></div>
        </div>
        <p class="analytics-meta" data-empty-trend role="status" hidden></p>
        <details class="analytics-trend-data"><summary>View trend data</summary><div data-trend-table></div></details>
        <div class="analytics-month-detail" aria-labelledby="analytics-month-title">
          <h4 id="analytics-month-title" aria-live="polite"></h4>
          <p class="analytics-meta" data-month-note></p>
          <div class="analytics-metrics" data-month-metrics></div>
        </div>
      </section>
      <section class="analytics-section" aria-labelledby="analytics-comparison-title">
        <div class="analytics-section-heading">
          <h3 id="analytics-comparison-title">Compare periods</h3>
          <div class="analytics-filters">
            <label>Compare by<select data-compare-by><option value="month">Month</option><option value="quarter">Quarter</option></select></label>
            <label>Baseline<select data-baseline></select></label>
            <label>Compare with<select data-target-period></select></label>
          </div>
        </div>
        <p class="analytics-meta analytics-method" data-comparison-note aria-live="polite"></p>
        <div class="analytics-comparison-grid" data-comparison></div>
      </section>
    </div>`;
  const find = selector => panel.querySelector(selector);
  const period = find("[data-period]");
  const filter = find("[data-platform]");
  const sort = find("[data-sort]");
  const metric = find("[data-metric]");
  const compareBy = find("[data-compare-by]");
  const baseline = find("[data-baseline]");
  const target = find("[data-target-period]");
  const canvas = find("canvas");
  const legend = find("[data-legend]");
  const status = find(".analytics-status");
  const retry = find(".analytics-retry");
  let timeline = [];
  let periods = [];
  let quarters = [];
  let detailMonth;
  let loading = false;
  let loaded = false;
  let chart;
  const chartPlatforms = new Set(platforms);
  const platformButtons = platforms.map(platform => {
    const button = element("button", "analytics-series analytics-series-" + platform.toLowerCase(), platform);
    button.type = "button";
    button.onclick = () => {
      if (chartPlatforms.has(platform)) chartPlatforms.delete(platform);
      else chartPlatforms.add(platform);
      renderTrend(periods[Number(period.value)], visiblePlatforms());
    };
    return button;
  });
  legend.append(...platformButtons);

  function renderPosts(selection, visible) {
    find("[data-ranking]").textContent = "Lifetime figures at the available export for posts published in the selected period.";
    const list = find("[data-posts]");
    list.replaceChildren();
    for (const platform of visible) {
      const column = element("div", "analytics-post-column");
      const posts = (selection.data.posts?.[platform] || [])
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

  function renderMetrics(group, selection, visible, expanded = false) {
    group.replaceChildren();
    for (const platform of visible) {
      const stats = selection.data.metrics?.[platform] || {};
      const items = expanded ? metrics.map(([key, label]) => [
        label, formatMetric(key, metricValue(stats, key)), key === "followers" ? snapshotNote(stats) : ""
      ]) : [
        ["Views", number(stats.views), Number.isFinite(stats.organicViews) ? number(stats.organicViews) + " organic" : ""],
        ["Engagement", number(stats.engagement), ""],
        ["Engagement rate", percentage(rate(stats)), "Interactions ÷ views"],
        ["Followers", number(stats.followers), [snapshotNote(stats), Number.isFinite(stats.follows) ? number(stats.follows) + " reported new follows" : ""].filter(Boolean).join(" · ")]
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
  }

  function selectTrendMonth(month, visible) {
    detailMonth = month;
    find("#analytics-month-title").textContent = month.label;
    find("[data-month-note]").textContent = month.note;
    renderMetrics(find("[data-month-metrics]"), month, visible, true);
    for (const button of panel.querySelectorAll("[data-month-button]")) {
      button.setAttribute("aria-pressed", String(button.dataset.monthButton === month.start));
    }
  }

  function renderTrend(selection, visible) {
    const rows = timeline.filter(month => month.start <= selection.end).map(month => ({
      month, label: shortMonth.format(asDate(month.start)), metrics: month.data.metrics
    }));
    const showToggles = visible.length > 1;
    const plotPlatforms = showToggles ? visible.filter(platform => chartPlatforms.has(platform)) : visible;
    find("[data-trend-note]").textContent = (showToggles ? "Toggle a platform to rescale the chart. " : "") +
      "Select a month on the chart or in the trend data to see its metrics.";
    legend.hidden = !showToggles;
    for (const button of platformButtons) {
      button.setAttribute("aria-pressed", String(chartPlatforms.has(button.textContent)));
    }
    const hasValues = rows.some(row => plotPlatforms.some(platform => Number.isFinite(metricValue(row.metrics[platform], metric.value))));
    find("[data-chart-frame]").hidden = !hasValues;
    const empty = find("[data-empty-trend]");
    empty.textContent = hasValues ? "" : plotPlatforms.length ?
      "No figures are available for this metric on the selected platforms." : "Turn on a platform to show the chart.";
    empty.hidden = hasValues;
    find(".analytics-trend-data").hidden = !plotPlatforms.length;
    chart = hasValues ? { rows, visible: plotPlatforms, metric: metric.value } : null;
    redrawTrend();
    function monthButton(month, className, text) {
      const button = element("button", className, text);
      button.type = "button";
      button.dataset.monthButton = month.start;
      button.setAttribute("aria-label", "Show metrics for " + month.label);
      button.title = month.label;
      button.onclick = () => selectTrendMonth(month, visible);
      return button;
    }
    find("[data-chart-months]").replaceChildren(...rows.map(({ month }) => monthButton(month, "analytics-chart-month")));
    const table = element("table");
    const head = table.createTHead().insertRow();
    for (const label of ["Period", ...plotPlatforms]) head.append(element("th", null, label));
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow();
      const monthHeader = element("th");
      monthHeader.scope = "row";
      monthHeader.append(monthButton(row.month, "analytics-table-month", row.month.label));
      tr.append(monthHeader);
      for (const platform of plotPlatforms) tr.insertCell().textContent = formatMetric(metric.value, metricValue(row.metrics[platform], metric.value));
    }
    find("[data-trend-table]").replaceChildren(table);
    const month = rows.find(row => row.month === detailMonth)?.month || rows.at(-1)?.month;
    if (month) selectTrendMonth(month, visible);
  }

  function redrawTrend() {
    if (chart && !panel.hidden) drawTrend(canvas, chart.rows, chart.visible, chart.metric);
  }

  const comparisonPeriods = () => compareBy.value === "quarter" ? quarters : timeline;

  function setComparisonPeriods() {
    const choices = [...comparisonPeriods()].reverse();
    for (const select of [baseline, target]) {
      select.replaceChildren(...choices.map(item => new Option(item.label, item.start)));
      select.disabled = choices.length < 2;
    }
    baseline.selectedIndex = choices.length > 1 ? 1 : 0;
  }

  function renderComparison(visible) {
    const choices = comparisonPeriods();
    const earlier = choices.find(item => item.start === baseline.value);
    const later = choices.find(item => item.start === target.value);
    const group = find("[data-comparison]");
    const note = find("[data-comparison-note]");
    group.replaceChildren();
    if (choices.length < 2 || earlier === later) {
      note.textContent = choices.length < 2 ? "Two reporting periods are needed for comparison." : "Choose two different periods to compare.";
      return;
    }
    const coverage = [earlier, later].filter(item => !item.complete).map(item => item.label + ". " + item.note);
    note.textContent = [...coverage, "Medians use lifetime views from available exports for posts published in each period. Facebook uses organic views. Instagram’s export does not split organic and paid views. Engagement rate changes are shown in percentage points."].join(" ");
    for (const platform of visible) {
      const table = element("table");
      const headings = table.createTHead().insertRow();
      for (const text of ["Metric", earlier.label, later.label, "Change", "% change"]) {
        const header = element("th", null, text);
        header.scope = "col";
        headings.append(header);
      }
      const before = earlier.data.metrics[platform];
      const after = later.data.metrics[platform];
      const body = table.createTBody();
      const medianLabel = platform === "Facebook" ? "Median organic views per post" : "Median views per post";
      const comparisonMetrics = [...metrics.slice(0, 2), ["medianPostViews", medianLabel], ...metrics.slice(2)];
      for (const [key, label] of comparisonMetrics) {
        const row = body.insertRow();
        const header = element("th", null, label);
        header.scope = "row";
        row.append(header);
        const values = [before, after].map(stats => {
          const value = metricValue(stats, key);
          const cell = row.insertCell();
          cell.textContent = formatMetric(key, value);
          if (key === "followers" && stats?.followerDate) cell.append(element("small", "analytics-meta", snapshotNote(stats)));
          if (key === "medianPostViews" && Number.isFinite(value)) {
            const posts = stats.viewSamplePosts;
            cell.append(element("small", "analytics-meta", posts + (posts === 1 ? " post" : " posts")));
          }
          return value;
        });
        const [base, compared] = values;
        const delta = compared - base;
        const canCompare = values.every(Number.isFinite);
        row.insertCell().textContent = canCompare ?
          (key === "rate" ? signedRate.format(delta) + " pp" : signedCount.format(delta)) : "—";
        const relative = row.insertCell();
        relative.textContent = "—";
        if (key === "rate" || !canCompare || base === 0) continue;
        const formatted = signedPercentage.format(delta / base);
        relative.textContent = formatted;
        if (formatted.startsWith("+")) relative.className = "analytics-change-positive";
        if (formatted.startsWith("-")) relative.className = "analytics-change-negative";
      }
      const block = element("div", "analytics-comparison-block");
      const title = element("h4", "analytics-platform", platform);
      title.id = "analytics-comparison-" + platform.toLowerCase();
      table.setAttribute("aria-labelledby", title.id);
      const scroll = element("div", "analytics-comparison-scroll");
      scroll.tabIndex = 0;
      scroll.setAttribute("role", "region");
      scroll.setAttribute("aria-label", platform + " comparison table");
      scroll.append(table);
      block.append(title, scroll);
      group.append(block);
    }
  }

  const visiblePlatforms = () => filter.selectedIndex === 0 ? platforms : [filter.value];

  function render() {
    const selection = periods[Number(period.value)];
    if (!selection) return;
    const visible = visiblePlatforms();
    renderPosts(selection, visible);
    renderMetrics(find("[data-metrics]"), selection, visible);
    find("[data-method]").textContent = [selection.note,
      "Meta Business Suite account views include paid and organic activity. Followers are dated snapshots. A dash indicates an unavailable figure."].filter(Boolean).join(" ");
    renderTrend(selection, visible);
    renderComparison(visible);
  }

  async function load() {
    if (loading || loaded) {
      redrawTrend();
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
      const reports = createReportingPeriods(data || []);
      periods = reports.periods;
      timeline = reports.months;
      quarters = reports.quarters;
      if (!periods.length) {
        status.textContent = "No analytics reports are available yet.";
        retry.hidden = false;
        return;
      }
      find("[data-coverage]").textContent = "Reporting coverage " + dateRange(periods[0].start, periods[0].end);
      period.replaceChildren(...periods.map((item, index) => new Option(item.label, String(index))));
      period.selectedIndex = timeline.length ? 1 : 0;
      period.disabled = false;
      setComparisonPeriods();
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
  metric.replaceChildren(...metrics.map(([key, label]) => new Option(label, key)));
  period.onchange = () => {
    detailMonth = null;
    render();
  };
  filter.onchange = sort.onchange = metric.onchange = render;
  compareBy.onchange = () => {
    setComparisonPeriods();
    renderComparison(visiblePlatforms());
  };
  baseline.onchange = target.onchange = () => renderComparison(visiblePlatforms());
  retry.onclick = load;
  new ResizeObserver(redrawTrend).observe(canvas);
  return { panel, load };
}
