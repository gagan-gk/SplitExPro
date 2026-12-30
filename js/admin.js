/* SplitExPro – privacy-safe admin: anonymous numbers + a few controls.
   The database only gives admins aggregate data (admin_overview / admin_users). */
const db = SX.db, esc = SX.esc, $ = id => document.getElementById(id);
let chart = null;

const bytes = n => {
  n = +n || 0;
  if (n < 1024) return n + " B";
  if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
  if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
  return (n / 1073741824).toFixed(2) + " GB";
};
const num = n => (+n || 0).toLocaleString("en-IN");
const day = d => d ? new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";

function gate(html) { $("gate").innerHTML = html; $("gate").classList.remove("hidden"); $("dash").classList.add("hidden"); }

async function load() {
  $("live").innerHTML = `<span class="dot busy"></span>Loading…`;
  const [o, u] = await Promise.all([db.rpc("admin_overview"), db.rpc("admin_users")]);
  if (o.error || u.error) { SX.toast(SX.cleanError(o.error || u.error), "err"); $("live").innerHTML = `<span class="dot"></span>Error`; return; }
  const d = o.data;
  $("sUsers").textContent = num(d.users);
  $("sNew").textContent = `+${num(d.new_7d)} this week` + (d.deleted_users ? ` · ${num(d.deleted_users)} deleted` : "");
  $("sA1").textContent = num(d.active_today);
  $("sA7").textContent = num(d.active_7d);
  $("sA30").textContent = num(d.active_30d);
  $("sSus").textContent = num(d.suspended);
  $("sR1").textContent = num(d.requests_today);
  $("sR30").textContent = num(d.requests_30d);
  $("sW30").textContent = `${num(d.writes_30d)} were changes`;
  $("sDb").textContent = bytes(d.db_bytes);
  $("sFiles").textContent = bytes(d.files_bytes);
  $("sGroups").textContent = num(d.groups);
  $("vV1").textContent = num(d.visitors_today);
  $("vV7").textContent = num(d.visitors_7d);
  $("vV30").textContent = num(d.visitors_30d);
  $("vViews").textContent = `${num(d.page_views_30d)} home page views`;
  $("vQS").textContent = num(d.quick_splits_30d);
  $("vQSp").textContent = `by ${num(d.quick_split_people_30d)} visitors`;
  $("vSign").textContent = num(d.new_30d);
  $("vConv").textContent = d.visitors_30d ? `${Math.round(100 * (d.new_30d || 0) / d.visitors_30d)}% of visitors signed up` : "";
  $("cSignups").checked = d.settings.signups_open !== false;
  if (document.activeElement !== $("cAnn")) $("cAnn").value = d.settings.announcement || "";

  $("tblU").innerHTML = `<thead><tr><th>User</th><th>Joined</th><th>Last active</th><th class="num">Requests (30d)</th>
    <th class="num">Changes (30d)</th><th class="num">Data used</th><th>Status</th><th></th></tr></thead><tbody>` +
    u.data.map(r => `<tr><td><code>${esc(r.code)}</code>${r.is_admin ? ' <span class="badge">admin</span>' : ""}</td>
      <td class="small">${day(r.joined)}</td><td class="small">${day(r.last_active)}</td>
      <td class="num">${num(r.requests_30d)}</td><td class="num">${num(r.writes_30d)}</td>
      <td class="num">${bytes((+r.data_bytes || 0) + (+r.file_bytes || 0))}</td>
      <td>${r.suspended ? '<span class="badge" style="color:var(--owe)">suspended</span>' : '<span class="badge">active</span>'}</td>
      <td>${r.is_admin ? "" : `<button class="btn sm ${r.suspended ? "" : "danger"}" onclick="suspend('${esc(r.code)}', ${!r.suspended})">${r.suspended ? "Unsuspend" : "Suspend"}</button>`}</td></tr>`).join("") +
    `</tbody>`;

  if (typeof Chart !== "undefined") {
    const dark = document.documentElement.getAttribute("data-theme") === "dark";
    const ink = dark ? "#e8eaed" : "#1d2125", grid = dark ? "#262c33" : "#e7e9ee";
    if (chart) chart.destroy();
    chart = new Chart($("chart"), {
      data: {
        labels: d.daily.map(x => new Date(x.day + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })),
        datasets: [
          { type: "bar", label: "Requests", data: d.daily.map(x => x.requests), backgroundColor: "rgba(11,107,255,.55)", borderRadius: 4, yAxisID: "y" },
          { type: "line", label: "Active users", data: d.daily.map(x => x.active), borderColor: "#10c9a8", backgroundColor: "#10c9a8", tension: .3, yAxisID: "y1" },
          { type: "line", label: "Website visitors", data: d.daily.map(x => x.visitors || 0), borderColor: "#f2643a", backgroundColor: "#f2643a", borderDash: [5, 4], tension: .3, yAxisID: "y1" }
        ]
      },
      options: {
        maintainAspectRatio: false, interaction: { mode: "index", intersect: false },
        plugins: { legend: { labels: { color: ink } } },
        scales: {
          x: { ticks: { color: ink, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 }, grid: { display: false } },
          y: { position: "left", ticks: { color: ink }, grid: { color: grid }, title: { display: true, text: "Requests", color: ink } },
          y1: { position: "right", ticks: { color: ink, precision: 0 }, grid: { display: false }, title: { display: true, text: "People", color: ink } }
        }
      }
    });
  }
  $("live").innerHTML = `<span class="dot live"></span>Updated ${new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}`;
}

async function setSetting(key, value) {
  const { error } = await db.rpc("admin_set_setting", { p_key: key, p_value: value });
  if (error) return SX.toast(SX.cleanError(error), "err");
  SX.toast("Saved ✓");
  load();
}

async function suspend(code, on) {
  code = (code || "").trim().toUpperCase();
  if (!/^U-[0-9A-F]{6}$/.test(code)) return SX.toast("Enter a code like U-1A2B3C", "err");
  if (on && !confirm(`Suspend ${code}? They won't be able to add or change anything until you unsuspend.`)) return;
  const { error } = await db.rpc("admin_set_suspended", { p_code: code, p_on: on });
  if (error) return SX.toast(SX.cleanError(error), "err");
  SX.toast(on ? `${code} suspended` : `${code} unsuspended`);
  load();
}

(async function start() {
  if (!SX.configured) return gate("Setup needed: fill <code>js/config.js</code> first.");
  const { data: { session } } = await db.auth.getSession();
  if (!session) return gate(`Please <a href="index.html">log in to the app</a> first with your admin account, then come back.`);
  const { data: p } = await db.from("profiles").select("is_admin").eq("id", session.user.id).maybeSingle();
  if (!p || !p.is_admin) return gate(`This account is not an admin.<br><span class="small muted">Run in Supabase → SQL Editor:</span><br>
    <code>update public.profiles set is_admin = true where email = '${esc(session.user.email.toLowerCase())}';</code>`);
  $("gate").classList.add("hidden"); $("dash").classList.remove("hidden");
  await load();
  setInterval(() => { if (document.visibilityState === "visible") load(); }, 60000);   // auto refresh every minute
})();
