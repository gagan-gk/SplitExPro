/* SplitExPro – admin dashboard: everything in the app, live, read-only (+ delete group) */
const db = SX.db, esc = SX.esc, $ = id => document.getElementById(id);
let D = { profiles: [], groups: [], gm: [], expenses: [], shares: [], comments: [] };
let openId = null, timer = null, current = "g";

const nm = id => { const p = D.profiles.find(x => x.id === id); return p ? (p.name || p.email) : "—"; };
const em = id => (D.profiles.find(x => x.id === id) || {}).email || "—";
const when = t => t ? new Date(t).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

function gate(html) { $("gate").innerHTML = html; $("gate").classList.remove("hidden"); $("dash").classList.add("hidden"); }

async function all(table, cols) {
  const out = [];
  for (let f = 0; ; f += 1000) {
    const { data, error } = await db.from(table).select(cols).range(f, f + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

async function load() {
  try {
    const [profiles, groups, gm, expenses, shares, comments] = await Promise.all([
      all("profiles", "id,email,name,is_admin,created_at"),
      all("groups", "id,name,emoji,created_by,simplify_debts,join_code,created_at"),
      all("group_members", "group_id,user_id,joined_at"),
      all("expenses", "*"),
      all("expense_shares", "expense_id,user_id,owed"),
      all("comments", "id,expense_id,user_id,body,created_at")
    ]);
    D = { profiles, groups, gm, expenses: expenses.map(e => ({ ...e, amount: +e.amount })), shares: shares.map(s => ({ ...s, owed: +s.owed })), comments };
    render();
  } catch (e) { SX.toast(SX.cleanError(e), "err"); }
}

function tab(t) {
  current = t;
  [["g", "tG", "paneG"], ["u", "tU", "paneU"], ["x", "tX", "paneX"]].forEach(([k, b, p]) => {
    $(b).classList.toggle("on", k === t); $(p).classList.toggle("hidden", k !== t);
  });
}

function render() {
  const q = $("q").value.trim().toLowerCase();
  const live = D.expenses.filter(e => !e.deleted_at);
  $("sU").textContent = D.profiles.length;
  $("sG").textContent = D.groups.length;
  $("sE").textContent = live.filter(e => e.kind === "expense").length;
  $("sP").textContent = live.filter(e => e.kind === "payment").length;
  $("sA").textContent = SX.money(live.filter(e => e.kind === "expense").reduce((a, e) => a + e.amount, 0));

  const groups = D.groups.map(g => {
    const ex = live.filter(e => e.group_id === g.id && e.kind === "expense");
    return { ...g, members: D.gm.filter(m => m.group_id === g.id).length, n: ex.length, sum: ex.reduce((a, e) => a + e.amount, 0) };
  }).filter(g => !q || g.name.toLowerCase().includes(q) || em(g.created_by).includes(q) || nm(g.created_by).toLowerCase().includes(q))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  $("tblG").innerHTML = `<thead><tr><th>Group</th><th>Created by</th><th>People</th><th>Expenses</th><th>Total</th><th>Created</th></tr></thead><tbody>` +
    (groups.map(g => `<tr class="click" onclick="openGroup('${g.id}')"><td>${esc(g.emoji)} ${esc(g.name)}</td><td>${esc(nm(g.created_by))}<div class="small muted">${esc(em(g.created_by))}</div></td>
      <td>${g.members}</td><td>${g.n}</td><td>${SX.money(g.sum)}</td><td class="small">${when(g.created_at)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">No groups</td></tr>`) + "</tbody>";

  const users = D.profiles.filter(p => !q || p.email.includes(q) || (p.name || "").toLowerCase().includes(q))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  $("tblU").innerHTML = `<thead><tr><th>User</th><th>Role</th><th>Groups</th><th>Expenses added</th><th>Signed up</th></tr></thead><tbody>` +
    users.map(p => `<tr><td>${esc(p.name)}<div class="small muted">${esc(p.email)}</div></td>
      <td>${p.is_admin ? '<span class="badge" style="color:var(--owe)">admin</span>' : '<span class="badge">user</span>'}</td>
      <td>${D.gm.filter(m => m.user_id === p.id).length}</td><td>${D.expenses.filter(e => e.created_by === p.id).length}</td>
      <td class="small">${when(p.created_at)}</td></tr>`).join("") + "</tbody>";

  const gname = id => { const g = D.groups.find(x => x.id === id); return g ? `${g.emoji} ${g.name}` : "Non-group"; };
  const ex = D.expenses.filter(e => !q || (e.description || "").toLowerCase().includes(q) || nm(e.paid_by).toLowerCase().includes(q) || gname(e.group_id).toLowerCase().includes(q))
    .sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 500);
  $("tblX").innerHTML = `<thead><tr><th>Date</th><th>What</th><th>Group</th><th>Paid by</th><th>Amount</th><th>Split between</th><th>Added</th></tr></thead><tbody>` +
    ex.map(e => `<tr style="${e.deleted_at ? "opacity:.5;text-decoration:line-through" : ""}"><td class="small">${e.spent_on}</td>
      <td>${e.kind === "payment" ? "💸 Payment" : esc(e.description)}</td><td>${esc(gname(e.group_id))}</td><td>${esc(nm(e.paid_by))}</td>
      <td>${SX.money(e.amount)}</td><td class="small">${D.shares.filter(s => s.expense_id === e.id).map(s => `${esc(nm(s.user_id))}: ${SX.money(s.owed)}`).join("<br>")}</td>
      <td class="small">${esc(nm(e.created_by))}<br>${when(e.created_at)}</td></tr>`).join("") + "</tbody>";

  if (openId) openGroup(openId, true);
}

function openGroup(id, silent) {
  const g = D.groups.find(x => x.id === id);
  if (!g) { openId = null; $("detail").classList.add("hidden"); return; }
  openId = id;
  const live = D.expenses.filter(e => e.group_id === id && !e.deleted_at);
  const nets = {};
  D.gm.filter(m => m.group_id === id).forEach(m => nets[m.user_id] = 0);
  live.forEach(e => {
    nets[e.paid_by] = (nets[e.paid_by] || 0) + e.amount;
    D.shares.filter(s => s.expense_id === e.id).forEach(s => nets[s.user_id] = (nets[s.user_id] || 0) - s.owed);
  });
  $("detail").classList.remove("hidden");
  $("detail").innerHTML = `
    <div class="row between" style="flex-wrap:wrap">
      <div><h3 style="margin:0">${esc(g.emoji)} ${esc(g.name)}</h3>
        <div class="small muted">Created by ${esc(nm(g.created_by))} · invite code <code>${esc(g.join_code)}</code> · simplify debts: ${g.simplify_debts ? "on" : "off"}</div></div>
      <div class="row"><button class="btn sm" onclick="openId=null;$('detail').classList.add('hidden')">Close</button>
        <button class="btn sm danger" onclick="delGroup('${g.id}')">Delete group</button></div>
    </div>
    <div class="label month">Balances</div>
    ${Object.entries(nets).map(([u, v]) => `<div class="row small" style="padding:4px 0"><span class="grow">${esc(nm(u))} <span class="muted">${esc(em(u))}</span></span>
      <b class="${v > 0.004 ? "pos" : v < -0.004 ? "neg" : "muted"}">${Math.abs(v) < 0.01 ? "settled" : (v > 0 ? "gets back " : "owes ") + SX.money(v)}</b></div>`).join("")}
    <div class="label month">Expenses (${live.length})</div>
    <div class="tw"><table><thead><tr><th>Date</th><th>What</th><th>Paid by</th><th>Amount</th><th>Comments</th></tr></thead><tbody>
    ${live.sort((a, b) => b.spent_on.localeCompare(a.spent_on)).map(e => `<tr><td class="small">${e.spent_on}</td><td>${e.kind === "payment" ? "💸 Payment" : esc(e.description)}</td>
      <td>${esc(nm(e.paid_by))}</td><td>${SX.money(e.amount)}</td><td class="small">${D.comments.filter(c => c.expense_id === e.id).length || ""}</td></tr>`).join("")}
    </tbody></table></div>`;
  if (!silent) $("detail").scrollIntoView({ behavior: "smooth" });
}

async function delGroup(id) {
  const g = D.groups.find(x => x.id === id);
  if (!g || !confirm(`Permanently delete "${g.name}" and all its expenses for every user? This cannot be undone.`)) return;
  const { error } = await db.from("groups").delete().eq("id", id);
  if (error) return SX.toast(error.message, "err");
  SX.toast("Group deleted");
  openId = null; $("detail").classList.add("hidden");
  load();
}

function exportAll() {
  if (typeof XLSX === "undefined") return SX.toast("Still loading, try again", "err");
  const gname = id => (D.groups.find(g => g.id === id) || {}).name || "Non-group";
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(D.profiles.map(p => ({ Name: p.name, Email: p.email, Admin: p.is_admin, SignedUp: p.created_at }))), "Users");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(D.groups.map(g => ({ Group: g.name, CreatedBy: em(g.created_by), Members: D.gm.filter(m => m.group_id === g.id).map(m => em(m.user_id)).join(", "), Created: g.created_at }))), "Groups");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(D.expenses.map(e => ({ Date: e.spent_on, Group: gname(e.group_id), Type: e.kind, Description: e.description, Category: e.category, Amount: e.amount, PaidBy: em(e.paid_by), AddedBy: em(e.created_by), Deleted: !!e.deleted_at }))), "Expenses");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(D.shares.map(s => { const e = D.expenses.find(x => x.id === s.expense_id) || {}; return { Date: e.spent_on, Description: e.description, Person: em(s.user_id), Owes: s.owed }; })), "Splits");
  XLSX.writeFile(wb, "SplitExPro-admin-export.xlsx");
}

(async function start() {
  if (!SX.configured) return gate("Setup needed: fill <code>js/config.js</code> first.");
  const { data: { session } } = await db.auth.getSession();
  if (!session) return gate(`Please <a href="index.html">log in to the app</a> first with your admin account, then come back.`);
  const { data: p } = await db.from("profiles").select("is_admin").eq("id", session.user.id).maybeSingle();
  if (!p || !p.is_admin) return gate(`Logged in as <b>${esc(session.user.email)}</b>, but this account is not an admin.<br>
      <span class="small muted">Run in Supabase → SQL Editor:</span><br><code>update public.profiles set is_admin = true where email = '${esc(session.user.email.toLowerCase())}';</code>`);
  $("gate").classList.add("hidden"); $("dash").classList.remove("hidden");
  await load();
  let ch = db.channel("admin-all");
  ["expenses", "expense_shares", "comments", "groups", "group_members", "profiles"].forEach(t =>
    ch = ch.on("postgres_changes", { event: "*", schema: "public", table: t }, () => { clearTimeout(timer); timer = setTimeout(load, 400); }));
  ch.subscribe(s => $("live").innerHTML = `<span class="sync"><span class="dot ${s === "SUBSCRIBED" ? "live" : ""}"></span>${s === "SUBSCRIBED" ? "Live" : esc(s)}</span>`);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") load(); });
})();
