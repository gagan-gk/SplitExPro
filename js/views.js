/* =================================================================
   Views + router (hash based: #/, #/groups, #/group/<id>, ...)
   ================================================================= */
const App = {
  route() {
    const raw = location.hash;
    if (raw === "" || raw === "#" || raw === "#/home") return { name: "landing" };
    if (/^#(access_token|error|type)=/.test(raw)) return { name: "home" };      // e-mail link coming back from Supabase
    const parts = (raw.replace(/^#\/?/, "") || "").split("/").filter(Boolean);
    const [a, b, c] = parts;
    if (!a) return { name: "home" };
    if (a === "group" && b) return { name: c === "settings" ? "groupSettings" : c === "charts" ? "groupCharts" : "group", id: b };
    if (a === "friend" && b) return { name: "friend", id: b };
    if (a === "expense" && b) return { name: "expense", id: b };
    if (a === "join" && b) return { name: "join", id: b };
    return { name: a };   // groups, friends, activity, account, all, charts
  },

  // installed app (home screen / Android APK) skips the marketing home page
  standalone() {
    return !!(window.Capacitor || navigator.standalone || matchMedia("(display-mode: standalone)").matches);
  },

  session(session) {
    this.authed = session || null;
    this.applyRoute();
  },

  // decides what to show for the current address + login state
  async applyRoute() {
    const session = this.authed, r = this.route();
    if (r.name === "join") sessionStorage.setItem("joinCode", r.id);

    if (r.name === "landing" && !this.standalone()) {
      Sheet.closeAll();
      Landing.show(!!session);
      return;
    }
    if (!session) {
      if (Store.me) { Store.me = null; Store.loaded = false; Store.unsubscribe(); Sheet.closeAll(); }
      show("authView");
      Auth.mode(r.name === "signup" || (r.name === "join" && !localStorage.getItem("sxHadAccount")) ? "signup" : "login");
      $("authBack").classList.toggle("hidden", this.standalone());
      Landing.track("login");
      document.title = "SplitExPro – log in";
      db.rpc("get_public_settings").then(({ data }) => {
        const n = $("authNotice"), msgs = [];
        if (r.name === "join") msgs.push("👥 Log in or sign up to join the group you were invited to.");
        if (data && data.announcement) msgs.push("📢 " + data.announcement);
        if (data && data.signups_open === false) msgs.push("New sign-ups are closed right now. Existing users can log in.");
        n.textContent = msgs.join("  ·  ");
        n.className = msgs.length ? "small banner" : "small hidden";
      });
      return;
    }
    if (["landing", "login", "signup"].includes(r.name)) { location.replace("#/"); return; }   // logged in → dashboard
    try { localStorage.setItem("sxHadAccount", "1"); } catch (e) {}
    document.title = "SplitExPro";
    if (Store.me && Store.me.id === session.user.id) { show("appView"); this.render(); return; }
    Store.me = session.user;
    show("appView");
    this.render();
    await Store.load();
    Store.subscribe();
    const pending = sessionStorage.getItem("joinCode");
    if (pending) { sessionStorage.removeItem("joinCode"); this.join(pending); }
  },

  async join(code) {
    if (this.joining === code) return;
    this.joining = code;
    try {
      const g = await rpc("join_group", { p_code: code });
      SX.toast(`You joined ${g.name} ✓`);
      await Store.load();
      location.hash = `#/group/${g.id}`;
    } catch (e) { SX.toast(SX.cleanError(e), "err"); location.hash = "#/"; }
    finally { this.joining = null; }
  },

  render() {
    if (!Store.me || $("appView").classList.contains("hidden")) return;
    const r = this.route();
    if (r.name === "join") { this.join(r.id); return; }
    const tab = { home: "home", groups: "groups", group: "groups", groupSettings: "groups", groupCharts: "groups",
                  friends: "friends", friend: "friends", activity: "activity", account: "account" }[r.name] || "home";
    document.querySelectorAll("#bottomnav a").forEach(a => a.classList.toggle("on", a.dataset.tab === tab));
    renderSide(r);
    const view = Views[r.name] || Views.home;
    // keep whatever the user is typing on the page when live data re-renders it
    const act = document.activeElement, keepId = act && act.id && $("page").contains(act) ? act.id : null, keepVal = keepId ? act.value : null;
    const out = Store.loaded ? view(r) : { title: "SplitExPro", body: `<div class="empty"><div class="e">⏳</div>Loading…</div>` };
    $("topbar").innerHTML = `
      ${out.back ? `<button class="icon-btn" onclick="history.length>1?history.back():location.hash='${out.back}'" aria-label="Back">←</button>` : ""}
      <h1>${out.title}</h1>${out.actions || ""}
      <span class="sync"></span>
      <button class="btn primary sm desk-only" onclick="Forms.expense()">＋ Add expense</button>`;
    $("page").innerHTML = banners() + out.body;
    $("aside").innerHTML = out.aside || (Store.loaded ? asideTotals() : "");
    $("fab").classList.toggle("hidden", !!out.noFab);
    setSync(Store.syncState || "busy");
    if (keepId && $(keepId)) { $(keepId).value = keepVal; $(keepId).focus(); }
    if (out.after) out.after();
  }
};

function banners() {
  const st = Store.status || {};
  let h = "";
  if (st.suspended) h += `<div class="banner warn">⛔ <div>Your account is suspended. You can view your data but can't add or change anything. Contact the app admin.</div></div>`;
  const a = (st.announcement || "").trim();
  if (a && localStorage.getItem("annDismissed") !== a)
    h += `<div class="banner">📢 <div>${esc(a)}</div><button class="x" onclick="localStorage.setItem('annDismissed', ${esc(JSON.stringify(a))});App.render()" aria-label="Dismiss">✕</button></div>`;
  return h;
}

function show(view) {
  ["setupView", "landingView", "authView", "resetView", "appView"].forEach(v => $(v).classList.toggle("hidden", v !== view));
  window.scrollTo(0, 0);
}

/* ---------- little render helpers ---------- */
const fmtDay = d => new Date(d + "T00:00:00");
const monthName = d => fmtDay(d).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const ago = t => {
  const s = (Date.now() - new Date(t)) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return Math.floor(s / 60) + " min ago";
  if (s < 86400) return Math.floor(s / 3600) + " h ago";
  if (s < 7 * 86400) return Math.floor(s / 86400) + " d ago";
  return new Date(t).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};

function balLine(b, who) {
  if (Math.abs(b) < 0.01) return `<span class="muted">settled up</span>`;
  return b > 0
    ? `<span class="pos">${who ? esc(who) + " owes you" : "you are owed"} <b>${SX.money(b)}</b></span>`
    : `<span class="neg">${who ? "you owe " + esc(who) : "you owe"} <b>${SX.money(b)}</b></span>`;
}
function balRight(b) {
  if (Math.abs(b) < 0.01) return `<div class="amt muted small">settled up</div>`;
  return `<div class="amt ${b > 0 ? "pos" : "neg"}">${b > 0 ? "owes you" : "you owe"}<b>${SX.money(b)}</b></div>`;
}

function expenseRow(e, { showGroup = false } = {}) {
  const me = Store.me.id, d = fmtDay(e.spent_on);
  const date = `<div class="date">${d.toLocaleDateString("en-IN", { month: "short" })}<b>${d.getDate()}</b></div>`;
  const grp = showGroup && e.group_id && Store.group(e.group_id) ? ` · ${esc(Store.group(e.group_id).name)}` : "";
  const nc = Store.comments.filter(c => c.expense_id === e.id).length;
  if (e.kind === "payment") {
    const to = (Store.sharesOf(e.id)[0] || {}).user_id;
    const eff = Store.myEffect(e);
    return `<a class="item ${e.deleted_at ? "deleted" : ""}" href="#/expense/${e.id}">${date}<div class="cat">💸</div>
      <div class="grow"><div class="ttl ellipsis">${esc(Store.name(e.paid_by))} paid ${esc(Store.name(to))}</div>
      <div class="muted small">Payment${grp}</div></div>
      ${eff ? `<div class="amt ${eff > 0 ? "pos" : "neg"}">${eff > 0 ? "you paid" : "you received"}<b>${SX.money(eff)}</b></div>` : `<div class="amt muted"><b>${SX.money(e.amount)}</b></div>`}</a>`;
  }
  const eff = Store.myEffect(e);
  const involved = e.paid_by === me || Store.sharesOf(e.id).some(s => s.user_id === me);
  const right = !involved ? `<div class="amt muted small">not involved</div>`
    : Math.abs(eff) < 0.01 ? `<div class="amt muted small">no balance</div>`
    : `<div class="amt ${eff > 0 ? "pos" : "neg"}">${eff > 0 ? "you lent" : "you borrowed"}<b>${SX.money(eff)}</b></div>`;
  return `<a class="item ${e.deleted_at ? "deleted" : ""}" href="#/expense/${e.id}">${date}<div class="cat">${catOf(e.category).emoji}</div>
    <div class="grow"><div class="ttl ellipsis">${esc(e.description)}</div>
    <div class="muted small ellipsis">${esc(Store.name(e.paid_by))} paid ${SX.money(e.amount)}${grp}${e.receipt_path ? " · 📎" : ""}${nc ? ` · 💬${nc}` : ""}</div></div>${right}</a>`;
}

function expenseList(list, opts) {
  if (!list.length) return `<div class="empty"><div class="e">🧾</div>No expenses yet.<br>Tap <b>Add expense</b> to start.</div>`;
  let html = "", cur = "";
  list.forEach(e => {
    const m = monthName(e.spent_on);
    if (m !== cur) { if (cur) html += `</div>`; html += `<div class="label month">${m}</div><div class="list">`; cur = m; }
    html += expenseRow(e, opts);
  });
  return html + `</div>`;
}

function summaryBlock() {
  const t = Store.totals();
  return `<div class="summary">
    <div><div class="label">Total balance</div><div class="v ${t.net > 0 ? "pos" : t.net < 0 ? "neg" : ""}">${t.net < 0 ? "−" : ""}${SX.money(t.net)}</div></div>
    <div><div class="label">You owe</div><div class="v neg">${SX.money(t.owe)}</div></div>
    <div><div class="label">You are owed</div><div class="v pos">${SX.money(t.owed)}</div></div></div>`;
}

function asideTotals() {
  const t = Store.totals();
  const rows = Store.people().map(f => [f, Store.friendBalance(f)]).filter(([, b]) => Math.abs(b) >= 0.01);
  return `<div class="label">Your balance</div>
    <div class="big ${t.net > 0 ? "pos" : t.net < 0 ? "neg" : ""}" style="margin:4px 0 14px">${t.net < 0 ? "−" : ""}${SX.money(t.net)}</div>
    ${rows.length ? rows.map(([f, b]) => `<a class="row" href="#/friend/${f}" style="padding:6px 0;color:inherit">${Store.avatar(f, "sm")}
      <div class="grow small"><div class="ellipsis">${esc(Store.name(f, { full: true }))}</div>${balLine(b)}</div></a>`).join("")
      : `<p class="muted small">You are all settled up 🎉</p>`}`;
}

function renderSide(r) {
  if (!Store.loaded) { $("side").innerHTML = `<div class="brand"><div class="brand-logo"><img src="icons/logo.png" alt=""></div>SplitExPro</div>`; return; }
  const on = (n, id) => r.name === n && (!id || r.id === id) ? "on" : "";
  $("side").innerHTML = `
    <div class="brand"><div class="brand-logo"><img src="icons/logo.png" alt=""></div>SplitExPro</div>
    <a class="nav-link ${on("home")}" href="#/">🏠 Dashboard</a>
    <a class="nav-link ${on("activity")}" href="#/activity">🕘 Recent activity</a>
    <a class="nav-link ${on("all")}" href="#/all">🧾 All expenses</a>
    <a class="nav-link ${on("charts")}" href="#/charts">📊 Charts</a>
    <div class="nav-sec"><span class="label">Groups</span><button onclick="Forms.newGroup()">+ add</button></div>
    ${Store.groups.map(g => `<a class="nav-item ${["group", "groupSettings", "groupCharts"].includes(r.name) && r.id === g.id ? "on" : ""}" href="#/group/${g.id}">
      <span>${esc(g.emoji)}</span><span class="ellipsis">${esc(g.name)}</span></a>`).join("") || `<div class="muted small" style="padding:0 10px">No groups yet</div>`}
    <div class="nav-sec"><span class="label">Friends</span><button onclick="Forms.addFriend()">+ add</button></div>
    ${Store.friends().map(f => `<a class="nav-item ${on("friend", f)}" href="#/friend/${f}">${Store.avatar(f, "sm")}<span class="ellipsis">${esc(Store.name(f, { full: true }))}</span></a>`).join("")
      || `<div class="muted small" style="padding:0 10px">No friends yet</div>`}
    <div class="nav-sec"><span class="label">You</span></div>
    <a class="nav-link ${on("account")}" href="#/account">⚙️ Account</a>`;
}

/* =================================================================
   VIEWS – each returns {title, body, actions?, back?, aside?, after?}
   ================================================================= */
const Views = {
  home() {
    const fl = Store.people().map(f => [f, Store.friendBalance(f)]);
    const open = fl.filter(([, b]) => Math.abs(b) >= 0.01).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
    const recent = Store.live().slice(0, 5);
    return {
      title: "Dashboard",
      body: `${summaryBlock()}
        <div class="actions"><button class="btn" onclick="Forms.settle()">💸 Settle up</button>
          <button class="btn" onclick="Forms.newGroup()">👥 New group</button>
          <button class="btn" onclick="Forms.addFriend()">🙋 Add friend</button>
          <button class="btn" onclick="pdfMine()">📄 My report</button></div>
        <div class="label month">Balances</div>
        ${open.length ? `<div class="list">${open.map(([f, b]) => `<a class="item" href="#/friend/${f}">${Store.avatar(f)}
          <div class="grow"><div class="ttl ellipsis">${esc(Store.name(f, { full: true }))}</div></div>${balRight(b)}</a>`).join("")}</div>`
          : `<div class="card pad empty" style="padding:24px"><div class="e">🎉</div>You are all settled up!</div>`}
        ${recent.length ? `<div class="row between"><div class="label month">Recent expenses</div><a class="small" href="#/all">See all</a></div>
          <div class="list">${recent.map(e => expenseRow(e, { showGroup: true })).join("")}</div>` : ""}
        ${!Store.groups.length && !Store.friends().length ? `<div class="card pad" style="margin-top:16px">
          <b>Welcome! 👋</b><p class="muted small" style="margin:6px 0 10px">Start by creating a group (trip, flat, office lunch…) or adding a friend by email.</p>
          <div class="row"><button class="btn primary" onclick="Forms.newGroup()">Create a group</button><button class="btn" onclick="Forms.addFriend()">Add friend</button></div></div>` : ""}`
    };
  },

  groups() {
    return {
      title: "Groups",
      actions: `<button class="icon-btn" onclick="Forms.newGroup()" title="New group">＋</button>`,
      body: Store.groups.length ? `<div class="list">${Store.groups.map(g => {
          const n = Store.groupNets(g.id)[Store.me.id] || 0;
          return `<a class="item" href="#/group/${g.id}"><div class="gicon">${esc(g.emoji)}</div>
            <div class="grow"><div class="ttl ellipsis">${esc(g.name)}</div><div class="small muted">${Store.groupMembers(g.id).length} people</div></div>
            ${Math.abs(n) < 0.01 ? `<div class="amt muted small">settled up</div>` : `<div class="amt ${n > 0 ? "pos" : "neg"}">${n > 0 ? "you are owed" : "you owe"}<b>${SX.money(n)}</b></div>`}</a>`;
        }).join("")}</div>
        <button class="btn block" style="margin-top:12px" onclick="Forms.newGroup()">＋ Start a new group</button>`
        : `<div class="empty"><div class="e">👥</div>No groups yet.<br><br><button class="btn primary" onclick="Forms.newGroup()">Create a group</button></div>`
    };
  },

  group(r) {
    const g = Store.group(r.id);
    if (!g) return notFound("Group");
    const me = Store.me.id;
    const debts = Store.groupDebts(g.id);
    const mine = debts.filter(d => d.from === me || d.to === me);
    const others = debts.filter(d => d.from !== me && d.to !== me);
    const list = Store.expenses.filter(e => e.group_id === g.id && !e.deleted_at);
    const total = list.filter(e => e.kind === "expense").reduce((a, e) => a + e.amount, 0);
    return {
      title: `${esc(g.emoji)} ${esc(g.name)}`, back: "#/groups",
      actions: `<button class="icon-btn" onclick="location.hash='#/group/${g.id}/settings'" title="Settings">⚙️</button>`,
      body: `
        <div class="card pad">
          ${mine.length ? mine.map(d => `<div class="line">${d.from === me
              ? `<span class="neg">You owe ${esc(Store.name(d.to, { full: true }))} <b>${SX.money(d.amt)}</b></span>`
              : `<span class="pos">${esc(Store.name(d.from, { full: true }))} owes you <b>${SX.money(d.amt)}</b></span>`}</div>`).join("")
            : `<div class="line muted">You are all settled up in this group.</div>`}
          ${others.length ? `<details style="margin-top:6px"><summary class="small muted" style="cursor:pointer">Other balances (${others.length})</summary>
            ${others.map(d => `<div class="small line">${esc(Store.name(d.from, { full: true }))} owes ${esc(Store.name(d.to, { full: true }))} <b>${SX.money(d.amt)}</b></div>`).join("")}</details>` : ""}
        </div>
        <div class="actions">
          <button class="btn warn" onclick="Forms.settle({group_id:'${g.id}'})">💸 Settle up</button>
          <button class="btn" onclick="location.hash='#/group/${g.id}/charts'">📊 Totals</button>
          <button class="btn" onclick="Forms.invite('${g.id}')">🔗 Invite</button>
          <button class="btn" onclick="exportGroup('${g.id}')">📊 Excel</button>
          <button class="btn" onclick="pdfGroup('${g.id}')">📄 PDF</button>
        </div>
        ${expenseList(list)}
        ${list.length ? `<p class="muted small right" style="margin-top:10px">Total group spending: <b>${SX.money(total)}</b></p>` : ""}`,
      aside: `<div class="label">Group balances</div>
        ${Store.groupMembers(g.id).map(u => { const n = Store.groupNets(g.id)[u] || 0; return `<div class="row" style="padding:7px 0">${Store.avatar(u, "sm")}
          <div class="grow small"><div class="ellipsis">${esc(Store.name(u, { full: true, you: false }))}</div>
          ${Math.abs(n) < 0.01 ? `<span class="muted">settled up</span>` : n > 0 ? `<span class="pos">gets back <b>${SX.money(n)}</b></span>` : `<span class="neg">owes <b>${SX.money(n)}</b></span>`}</div></div>`; }).join("")}`
    };
  },

  groupSettings(r) {
    const g = Store.group(r.id);
    if (!g) return notFound("Group");
    const me = Store.me.id, owner = g.created_by === me, nets = Store.groupNets(g.id);
    return {
      title: "Group settings", back: `#/group/${g.id}`, noFab: true,
      body: `
        <div class="hero"><div class="gicon lg">${esc(g.emoji)}</div><div class="grow"><h2 class="ellipsis">${esc(g.name)}</h2>
          <button class="btn sm" onclick="Forms.editText('Rename group', ${esc(JSON.stringify(g.name))}, 80, v => db.from('groups').update({name:v}).eq('id','${g.id}').then(r=>{if(r.error)throw r.error}))">Rename</button></div></div>
        <div class="row between"><div class="label month">People (${Store.groupMembers(g.id).length})</div></div>
        <div class="list">
          <div class="item" onclick="Forms.addMember('${g.id}')"><div class="avatar" style="background:var(--soft);color:var(--accent-ink)">＋</div><div class="grow ttl">Add people</div></div>
          <div class="item" onclick="Forms.invite('${g.id}')"><div class="avatar" style="background:var(--soft);color:var(--accent-ink)">🔗</div><div class="grow ttl">Invite via link</div></div>
          ${Store.groupMembers(g.id).map(u => `<div class="item static">${Store.avatar(u)}
            <div class="grow"><div class="ttl ellipsis">${esc(Store.name(u, { full: true, you: false }))}${u === me ? " (you)" : ""}${u === g.created_by ? ' <span class="badge">creator</span>' : ""}</div>
            <div class="small muted ellipsis">${esc(Store.p(u)?.email || "")}</div></div>
            <div class="amt small ${nets[u] > 0 ? "pos" : nets[u] < 0 ? "neg" : "muted"}">${Math.abs(nets[u] || 0) < 0.01 ? "settled" : (nets[u] > 0 ? "gets back " : "owes ") + SX.money(nets[u])}</div>
            ${owner && u !== me ? `<button class="icon-btn" title="Remove" onclick="removeMember('${g.id}','${u}')">✕</button>` : ""}</div>`).join("")}
        </div>
        <div class="label month">Settings</div>
        <div class="card pad">
          <label class="toggle"><div><b>Simplify group debts</b><div class="small muted">Fewer payments: e.g. A owes B and B owes C → A pays C directly.</div></div>
            <input type="checkbox" ${g.simplify_debts ? "checked" : ""} onchange="db.from('groups').update({simplify_debts:this.checked}).eq('id','${g.id}').then(r=>{if(r.error)SX.toast(r.error.message,'err');else Store.load()})"></label>
        </div>
        <div class="label month">Danger zone</div>
        <div class="list">
          <div class="item" onclick="removeMember('${g.id}','${me}')"><div class="grow ttl neg">🚪 Leave group</div></div>
          ${owner ? `<div class="item" onclick="deleteGroup('${g.id}')"><div class="grow ttl neg">🗑 Delete group</div></div>` : ""}
        </div>`
    };
  },

  groupCharts(r) {
    const g = Store.group(r.id);
    if (!g) return notFound("Group");
    const list = Store.groupExpenses(g.id).filter(e => e.kind === "expense");
    return chartsView(`${esc(g.emoji)} ${esc(g.name)} – totals`, list, `#/group/${g.id}`, true);
  },

  charts() {
    const list = Store.live().filter(e => e.kind === "expense");
    return chartsView("Charts", list, "#/", false);
  },

  friends() {
    const fl = Store.friends();
    return {
      title: "Friends",
      actions: `<button class="icon-btn" onclick="Forms.addFriend()" title="Add friend">＋</button>`,
      body: `${summaryBlock()}<div class="gap"></div>
        ${fl.length ? `<div class="list">${fl.map(f => `<a class="item" href="#/friend/${f}">${Store.avatar(f)}
          <div class="grow"><div class="ttl ellipsis">${esc(Store.name(f, { full: true }))}</div><div class="small muted ellipsis">${esc(Store.p(f).email)}</div></div>
          ${balRight(Store.friendBalance(f))}</a>`).join("")}</div>`
          : `<div class="empty"><div class="e">🙋</div>No friends yet.</div>`}
        <button class="btn block" style="margin-top:12px" onclick="Forms.addFriend()">＋ Add friend by email</button>`
    };
  },

  friend(r) {
    const f = r.id, p = Store.p(f);
    if (!p) return notFound("Friend");
    const b = Store.friendBalance(f);
    const br = Store.friendBreakdown(f);
    const me = Store.me.id;
    const shared = Store.expenses.filter(e => !e.deleted_at && (
      (e.paid_by === f || Store.sharesOf(e.id).some(s => s.user_id === f)) &&
      (e.paid_by === me || Store.sharesOf(e.id).some(s => s.user_id === me))));
    return {
      title: esc(Store.name(f, { full: true })), back: "#/friends",
      body: `
        <div class="hero">${Store.avatar(f, "lg")}<div class="grow"><h2 class="ellipsis">${esc(Store.name(f, { full: true }))}</h2>
          <div class="small muted ellipsis">${esc(p.email)}</div></div></div>
        <div class="card pad"><div style="font-size:18px">${balLine(b, Store.name(f))}</div>
          ${br.length > 1 || (br.length === 1 && br[0].group_id) ? br.map(x => `<div class="small line muted">
            ${x.group_id ? `In <a href="#/group/${x.group_id}">${esc(Store.group(x.group_id)?.name || "a group")}</a>` : "Non-group"}:
            ${x.bal > 0 ? `<span class="pos">owes you ${SX.money(x.bal)}</span>` : `<span class="neg">you owe ${SX.money(x.bal)}</span>`}</div>`).join("") : ""}
        </div>
        <div class="actions">
          <button class="btn warn" onclick="Forms.settle({friend_id:'${f}'})">💸 Settle up</button>
          <button class="btn" onclick="Forms.expense({group_id:null, friend_id:'${f}'})">＋ Add expense</button>
          <button class="btn" onclick="pdfFriend('${f}')">📄 PDF</button>
          ${Store.friendIds.has(f) ? `<button class="btn ghost danger" onclick="removeFriend('${f}')">Remove friend</button>` : ""}
        </div>
        ${expenseList(shared, { showGroup: true })}`
    };
  },

  all() {
    const list = Store.live();
    return { title: "All expenses", actions: `<button class="btn sm" onclick="pdfMine()">📄 PDF</button>`, body: expenseList(list, { showGroup: true }) };
  },

  activity() {
    const me = Store.me.id;
    const ev = [];
    Store.expenses.forEach(e => {
      ev.push({ t: e.created_at, by: e.created_by, e, kind: "add" });
      if (e.updated_at && e.updated_by && new Date(e.updated_at) - new Date(e.created_at) > 5000 && !e.deleted_at)
        ev.push({ t: e.updated_at, by: e.updated_by, e, kind: "edit" });
      if (e.deleted_at) ev.push({ t: e.deleted_at, by: e.deleted_by, e, kind: "del" });
    });
    Store.comments.forEach(c => {
      const e = Store.expenses.find(x => x.id === c.expense_id);
      if (e) ev.push({ t: c.created_at, by: c.user_id, e, kind: "comment", c });
    });
    ev.sort((a, b) => new Date(b.t) - new Date(a.t));
    const items = ev.slice(0, 150).map(x => {
      const e = x.e, who = `<b>${esc(Store.name(x.by))}</b>`;
      const what = e.kind === "payment"
        ? `a payment from ${esc(Store.name(e.paid_by))} to ${esc(Store.name((Store.sharesOf(e.id)[0] || {}).user_id))}`
        : `“${esc(e.description)}”`;
      const where = e.group_id && Store.group(e.group_id) ? ` in <b>${esc(Store.group(e.group_id).name)}</b>` : "";
      const txt = x.kind === "add" ? (e.kind === "payment" ? `${who} recorded ${what}${where}` : `${who} added ${what}${where}`)
        : x.kind === "edit" ? `${who} updated ${what}${where}`
        : x.kind === "del" ? `${who} deleted ${what}${where}`
        : `${who} commented on ${what}: <span class="muted">“${esc(x.c.body.slice(0, 80))}”</span>`;
      const eff = Store.myEffect(e);
      const sub = x.kind === "comment" || x.kind === "del" || Math.abs(eff) < 0.01 ? ""
        : e.kind === "payment" ? `<span class="${eff > 0 ? "pos" : "neg"}">${eff > 0 ? "You paid" : "You received"} ${SX.money(eff)}</span>`
        : `<span class="${eff > 0 ? "pos" : "neg"}">${eff > 0 ? "You get back" : "You owe"} ${SX.money(eff)}</span>`;
      const icon = x.kind === "comment" ? "💬" : x.kind === "del" ? "🗑️" : e.kind === "payment" ? "💸" : catOf(e.category).emoji;
      return `<a class="item" href="#/expense/${e.id}"><div class="cat">${icon}</div>
        <div class="grow small"><div>${txt}</div><div>${sub} <span class="muted">${ago(x.t)}</span></div></div></a>`;
    });
    return { title: "Recent activity", body: items.length ? `<div class="list">${items.join("")}</div>` : `<div class="empty"><div class="e">🕘</div>No activity yet.</div>` };
  },

  expense(r) {
    const e = Store.expenses.find(x => x.id === r.id);
    if (!e) return notFound("Expense");
    const me = Store.me.id, g = e.group_id && Store.group(e.group_id);
    const shares = Store.sharesOf(e.id);
    const comments = Store.comments.filter(c => c.expense_id === e.id);
    const pay = e.kind === "payment";
    const to = pay ? (shares[0] || {}).user_id : null;
    const unit = { percent: "%", shares: " share(s)" }[e.split_type];
    return {
      title: pay ? "Payment" : esc(e.description), back: g ? `#/group/${g.id}` : "#/", noFab: true,
      actions: e.deleted_at ? "" : `${pay ? "" : `<button class="icon-btn" title="Edit" onclick="Forms.expense({id:'${e.id}'})">✏️</button>`}
        <button class="icon-btn" title="Delete" onclick="deleteExpense('${e.id}')">🗑️</button>`,
      body: `
        ${e.deleted_at ? `<div class="card pad" style="margin-bottom:12px;border-color:var(--owe)">🗑️ Deleted by ${esc(Store.name(e.deleted_by))} ${ago(e.deleted_at)}
          <button class="btn sm" style="margin-left:8px" onclick="restoreExpense('${e.id}')">Restore</button></div>` : ""}
        <div class="hero"><div class="gicon lg">${pay ? "💸" : catOf(e.category).emoji}</div>
          <div class="grow"><h2>${pay ? `${esc(Store.name(e.paid_by))} paid ${esc(Store.name(to))}` : esc(e.description)}</h2>
          <div class="big">${SX.money(e.amount)}</div>
          <div class="small muted">${fmtDay(e.spent_on).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
            ${g ? ` · <a href="#/group/${g.id}">${esc(g.emoji)} ${esc(g.name)}</a>` : " · Non-group"}${pay ? "" : ` · ${catOf(e.category).name}`}</div></div></div>
        <div class="small muted" style="margin-bottom:12px">Added by ${esc(Store.name(e.created_by))} ${ago(e.created_at)}${
          e.updated_by && new Date(e.updated_at) - new Date(e.created_at) > 5000 ? ` · updated by ${esc(Store.name(e.updated_by))} ${ago(e.updated_at)}` : ""}</div>
        ${pay ? "" : `<div class="list">
          <div class="item static">${Store.avatar(e.paid_by)}<div class="grow"><b>${esc(Store.name(e.paid_by, { full: true }))}</b> paid <b>${SX.money(e.amount)}</b></div></div>
          ${shares.map(s => `<div class="item static" style="padding-left:30px">${Store.avatar(s.user_id, "sm")}
            <div class="grow small">${esc(Store.name(s.user_id, { full: true }))} ${s.user_id === me ? "owe" : "owes"} <b>${SX.money(s.owed)}</b>
            ${unit && s.input != null ? `<span class="muted">(${+s.input}${unit})</span>` : ""}</div></div>`).join("")}</div>`}
        ${e.notes ? `<div class="label month">Notes</div><div class="card pad" style="white-space:pre-wrap">${esc(e.notes)}</div>` : ""}
        ${e.receipt_path ? `<div class="label month">Receipt</div><div id="rcpt" class="card pad muted small">Loading photo…</div>` : ""}
        <div class="label month">Comments</div>
        <div class="card pad">
          ${comments.map(c => `<div class="comment"><div class="row">${Store.avatar(c.user_id, "sm")}<div class="grow small">
            <b>${esc(Store.name(c.user_id))}</b> <span class="muted">${ago(c.created_at)}</span>
            ${c.user_id === me ? `<button class="btn ghost sm" style="float:right;padding:0 6px" onclick="deleteComment('${c.id}')">✕</button>` : ""}
            <div style="white-space:pre-wrap">${esc(c.body)}</div></div></div></div>`).join("") || `<div class="muted small">No comments yet.</div>`}
          <div class="row" style="margin-top:10px"><input id="cBody" maxlength="1000" placeholder="Add a comment" onkeydown="if(event.key==='Enter')addComment('${e.id}')">
            <button class="btn primary" onclick="addComment('${e.id}')">Post</button></div>
        </div>`,
      after: async () => {
        if (!e.receipt_path) return;
        const { data } = await db.storage.from("receipts").createSignedUrl(e.receipt_path, 3600);
        const box = $("rcpt");
        if (box) box.innerHTML = data ? `<a href="${esc(data.signedUrl)}" target="_blank" rel="noopener"><img class="receipt-prev" src="${esc(data.signedUrl)}" alt="Receipt"></a>` : "Could not load photo";
      }
    };
  },

  account() {
    const p = Store.p(Store.me.id) || { email: Store.me.email, name: "" };
    const t = SX.theme();
    return {
      title: "Account", noFab: true,
      body: `
        <div class="hero"><label class="photo-edit" title="Change photo">${Store.avatar(Store.me.id, "lg")}
            <input type="file" accept="image/*" class="hidden" onchange="uploadAvatar(this.files[0])"></label>
          <div class="grow"><h2 class="ellipsis">${esc(p.name || "—")}</h2>
          <div class="small muted ellipsis">${esc(p.email)}</div>
          ${Store.private.phone || Store.private.city ? `<div class="small muted ellipsis">${esc([Store.private.phone, Store.private.city].filter(Boolean).join(" · "))} <span title="Only you can see this">🔒</span></div>` : ""}</div></div>
        <div class="list">
          <label class="item"><div class="grow ttl">📷 ${p.avatar_url ? "Change" : "Add"} profile photo</div>
            <input type="file" accept="image/*" class="hidden" onchange="uploadAvatar(this.files[0])"></label>
          ${p.avatar_url ? `<div class="item" onclick="removeAvatar()"><div class="grow ttl">🧹 Remove photo</div></div>` : ""}
          <div class="item" onclick="editDetails()"><div class="grow ttl">📝 Mobile & city <span class="small muted">(private)</span></div></div>
          <div class="item" onclick="pdfMine()"><div class="grow ttl">📄 Download my report (PDF)</div></div>
          <div class="item" onclick="Forms.editText('Your name', ${esc(JSON.stringify(p.name || ""))}, 60, v => db.from('profiles').update({name:v}).eq('id', Store.me.id).then(r=>{if(r.error)throw r.error}))">
            <div class="grow ttl">✏️ Change name</div></div>
          <div class="item static"><div class="grow ttl">🌗 Theme</div>
            <div class="seg" style="width:220px">${["system", "light", "dark"].map(x => `<button class="${t === x ? "on" : ""}" onclick="SX.setTheme('${x}');App.render()">${x[0].toUpperCase() + x.slice(1)}</button>`).join("")}</div></div>
          ${App.installPrompt ? `<div class="item" onclick="App.install()"><div class="grow ttl">📲 Install app on this device</div></div>` : ""}
          ${p.is_admin ? `<a class="item" href="admin.html"><div class="grow ttl">🛡️ Admin dashboard</div></a>` : ""}
          <div class="item" onclick="Auth.logout()"><div class="grow ttl neg">↪ Log out</div></div>
        </div>
        <div class="label month">Danger zone</div>
        <div class="list"><div class="item" onclick="deleteAccount()"><div class="grow"><div class="ttl neg">🗑 Delete my account</div>
          <div class="small muted">All balances must be settled first.</div></div></div></div>
        <p class="muted small" style="margin-top:16px">Changes sync live to every device where you're logged in. <span class="sync"></span></p>`
    };
  }
};

function notFound(what) {
  return { title: what, back: "#/", body: `<div class="empty"><div class="e">🤷</div>${what} not found. It may have been deleted or you were removed.</div>` };
}

/* ---------- charts ---------- */
let charts = [];
function chartsView(title, list, back, isGroup) {
  const me = Store.me.id;
  const modes = isGroup ? [["total", "Group total"], ["mine", "My share"]] : [["mine", "My share"], ["paid", "I paid"]];
  const mode = App.chartMode && modes.some(m => m[0] === App.chartMode) ? App.chartMode : modes[0][0];
  const val = e => mode === "total" ? e.amount : mode === "paid" ? (e.paid_by === me ? e.amount : 0)
    : ((Store.sharesOf(e.id).find(s => s.user_id === me) || {}).owed || 0);
  const byCat = {}, byMonth = {};
  list.forEach(e => {
    const v = val(e); if (!v) return;
    byCat[e.category] = (byCat[e.category] || 0) + v;
    const m = e.spent_on.slice(0, 7);
    byMonth[m] = (byMonth[m] || 0) + v;
  });
  const total = Object.values(byCat).reduce((a, b) => a + b, 0);
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const months = Object.keys(byMonth).sort().slice(-12);
  return {
    title, back, noFab: true,
    body: `
      <div class="seg" style="margin-bottom:14px">${modes.map(([k, n]) => `<button class="${k === mode ? "on" : ""}" onclick="App.chartMode='${k}';App.render()">${n}</button>`).join("")}</div>
      <div class="card pad"><div class="label">Total</div><div class="big">${SX.money(total)}</div></div>
      ${total ? `
      <div class="label month">By category</div>
      <div class="card pad"><div class="chart-box"><canvas id="cCat"></canvas></div>
        <div style="margin-top:10px">${cats.map(([k, v]) => `<div class="row between small line"><span>${catOf(k).emoji} ${catOf(k).name}</span><b>${SX.money(v)}</b></div>`).join("")}</div></div>
      <div class="label month">By month</div>
      <div class="card pad"><div class="chart-box"><canvas id="cMon"></canvas></div></div>` : `<div class="empty">Nothing to show yet.</div>`}`,
    after: () => {
      charts.forEach(c => c.destroy()); charts = [];
      if (!total || typeof Chart === "undefined") return;
      const dark = document.documentElement.getAttribute("data-theme") === "dark";
      const ink = dark ? "#e8eaed" : "#1d2125", grid = dark ? "#262c33" : "#e7e9ee";
      charts.push(new Chart($("cCat"), {
        type: "doughnut",
        data: { labels: cats.map(([k]) => catOf(k).name), datasets: [{ data: cats.map(c => SX.round2(c[1])), backgroundColor: cats.map((_, i) => SX.palette[i % SX.palette.length]), borderWidth: 0 }] },
        options: { maintainAspectRatio: false, cutout: "62%", plugins: { legend: { display: false } } }
      }));
      charts.push(new Chart($("cMon"), {
        type: "bar",
        data: { labels: months.map(m => new Date(m + "-01").toLocaleDateString("en-IN", { month: "short", year: "2-digit" })),
                datasets: [{ data: months.map(m => SX.round2(byMonth[m])), backgroundColor: "#1cc29f", borderRadius: 6 }] },
        options: { maintainAspectRatio: false, plugins: { legend: { display: false } },
          scales: { x: { ticks: { color: ink }, grid: { display: false } }, y: { ticks: { color: ink }, grid: { color: grid } } } }
      }));
    }
  };
}

/* ---------- actions used from views ---------- */
function deleteExpense(id) {
  Forms.confirm("Delete expense?", "It will be removed from everyone's balances. You can restore it later from Activity.", "Delete", async () => {
    await rpc("delete_expense", { p_id: id });
    SX.toast("Deleted", null, { label: "Undo", fn: () => restoreExpense(id) });
    await Store.load();
  });
}
async function restoreExpense(id) {
  try { await rpc("restore_expense", { p_id: id }); SX.toast("Restored ✓"); await Store.load(); }
  catch (e) { SX.toast(SX.cleanError(e), "err"); }
}
async function addComment(eid) {
  const el = $("cBody"), body = el.value.trim();
  if (!body) return;
  el.disabled = true;
  const { error } = await db.from("comments").insert({ expense_id: eid, user_id: Store.me.id, body });
  el.disabled = false;
  if (error) return SX.toast(error.message, "err");
  el.value = "";
  await Store.load();
}
async function deleteComment(id) {
  const { error } = await db.from("comments").delete().eq("id", id);
  if (error) return SX.toast(error.message, "err");
  await Store.load();
}
function removeMember(gid, uid) {
  const self = uid === Store.me.id;
  Forms.confirm(self ? "Leave group?" : `Remove ${esc(Store.name(uid, { full: true }))}?`,
    "Only possible when the balance is settled. Expenses stay in the group history.", self ? "Leave" : "Remove", async () => {
      await rpc("remove_group_member", { p_group: gid, p_user: uid });
      await Store.load();
      if (self) location.hash = "#/groups";
    });
}
function deleteGroup(gid) {
  const g = Store.group(gid);
  Forms.confirm("Delete group?", `“${esc(g.name)}” and ALL its expenses will be deleted for everyone. This cannot be undone.`, "Delete forever", async () => {
    const { error } = await db.from("groups").delete().eq("id", gid);
    if (error) throw error;
    location.hash = "#/groups";
    await Store.load();
  });
}
function removeFriend(fid) {
  Forms.confirm("Remove friend?", "Your shared expenses and balances stay. You just won't see them in your friends list unless you share a group.", "Remove", async () => {
    await rpc("remove_friend", { p_user: fid });
    location.hash = "#/friends";
    await Store.load();
  });
}

function exportGroup(gid) {
  if (typeof XLSX === "undefined") return SX.toast("Export is still loading, try again", "err");
  const g = Store.group(gid), list = Store.groupExpenses(gid);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.map(e => ({
    Date: e.spent_on, Type: e.kind, Description: e.description, Category: catOf(e.category).name,
    Amount: e.amount, PaidBy: Store.name(e.paid_by, { you: false, full: true }), Split: e.split_type, Notes: e.notes
  }))), "Expenses");
  const rows = [];
  list.forEach(e => Store.sharesOf(e.id).forEach(s => rows.push({ Date: e.spent_on, Description: e.description, Person: Store.name(s.user_id, { you: false, full: true }), Owes: s.owed })));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), "Splits");
  const nets = Store.groupNets(gid);
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Object.entries(nets).map(([u, v]) => ({ Person: Store.name(u, { you: false, full: true }), Balance: v }))), "Balances");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Store.groupDebts(gid).map(d => ({ From: Store.name(d.from, { you: false, full: true }), To: Store.name(d.to, { you: false, full: true }), Amount: d.amt }))), "Who pays whom");
  XLSX.writeFile(wb, (g.name.replace(/[^\w\- ]+/g, "").trim() || "group") + ".xlsx");
}

/* ---------- PDF report for a group ---------- */
function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return res();
    const el = document.createElement("script");
    el.src = src; el.dataset.src = src;
    el.onload = res; el.onerror = () => rej(new Error("Could not load " + src));
    document.head.appendChild(el);
  });
}
async function imageData(src) {
  const blob = await (await fetch(src)).blob();
  return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
}
// built-in PDF fonts have no ₹ sign or emoji, so use "Rs." and plain text
const pdfMoney = n => "Rs. " + Math.abs(+n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pdfText = v => String(v ?? "").replace(/[^\x20-\x7E\u00A0-\u00FF]/g, "").replace(/\s+/g, " ").trim();
const pdfName = u => pdfText(Store.name(u, { you: false, full: true })) || "Someone";

/* builds a branded PDF: header, summary boxes, then tables */
async function buildPdf({ filename, title, subtitle, boxes = [], sections = [] }) {
  SX.toast("Making PDF…");
  try {
    await loadScript("js/vendor/jspdf.umd.min.js");
    await loadScript("js/vendor/jspdf.plugin.autotable.min.js");
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "pt", format: "a4" });
    const table = opts => (doc.autoTable ? doc.autoTable(opts) : window.jspdf_autotable.autoTable(doc, opts));
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 40;
    const blue = [11, 107, 255], green = [13, 143, 116], red = [214, 80, 40], ink = [29, 33, 37], grey = [107, 114, 128];

    try { doc.addImage(await imageData("icons/logo.png"), "PNG", M, 30, 44, 44); } catch (e) { /* logo optional */ }
    doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(...ink);
    doc.text(pdfText(title) || "Report", M + 56, 50);
    doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(...grey);
    doc.text(pdfText(subtitle), M + 56, 66);
    doc.text(`Generated ${new Date().toLocaleString("en-IN")}`, M + 56, 80);

    let y = 104;
    if (boxes.length) {
      const bw = (W - 2 * M - 10 * (boxes.length - 1)) / boxes.length;
      boxes.forEach(([label, val, tone], i) => {
        const x = M + i * (bw + 10);
        doc.setDrawColor(231, 233, 238); doc.setFillColor(246, 247, 249); doc.roundedRect(x, y, bw, 46, 6, 6, "FD");
        doc.setFontSize(8); doc.setTextColor(...grey); doc.text(label.toUpperCase(), x + 10, y + 16);
        doc.setFont("helvetica", "bold"); doc.setFontSize(13);
        doc.setTextColor(...(tone === "pos" ? green : tone === "neg" ? red : ink)); doc.text(val, x + 10, y + 35);
        doc.setFont("helvetica", "normal");
      });
      y += 66;
    }
    const head = { fillColor: blue, textColor: 255, fontStyle: "bold", fontSize: 9 };
    const base = { fontSize: 9, cellPadding: 5, textColor: ink, lineColor: [231, 233, 238], valign: "top" };
    sections.forEach(sec => {
      if (y > H - 120) { doc.addPage(); y = 50; }
      doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(...ink); doc.text(sec.heading, M, y);
      doc.setFont("helvetica", "normal"); y += 8;
      const body = sec.body.length ? sec.body : [[{ content: sec.empty || "Nothing here", colSpan: sec.head.length, styles: { textColor: grey } }]];
      table({
        startY: y, margin: { left: M, right: M }, headStyles: head, styles: base,
        theme: sec.striped ? "striped" : "grid", alternateRowStyles: { fillColor: [246, 247, 249] },
        columnStyles: sec.columnStyles || {}, head: [sec.head], body,
        didParseCell: d => {
          if (d.section !== "body" || typeof d.cell.raw !== "string") return;
          if (/^(Gets back|Owes you|You get back|You lent|\+)/.test(d.cell.raw)) d.cell.styles.textColor = green;
          else if (/^(Owes |You owe|You borrowed|-)/.test(d.cell.raw)) d.cell.styles.textColor = red;
          else if (/^Settled/.test(d.cell.raw)) d.cell.styles.textColor = grey;
        }
      });
      y = doc.lastAutoTable.finalY + 26;
    });
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(...grey);
      doc.text("Made with SplitExPro", M, H - 20);
      doc.text(`Page ${i} of ${pages}`, W - M, H - 20, { align: "right" });
    }
    doc.save((pdfText(filename).replace(/[^\w\- ]+/g, "").trim() || "report") + ".pdf");
  } catch (e) {
    SX.toast("PDF failed: " + SX.cleanError(e), "err");
  }
}

const dateRange = list => list.length ? `${list[list.length - 1].spent_on} to ${list[0].spent_on}` : "no expenses yet";
const byDateAsc = (a, b) => a.spent_on.localeCompare(b.spent_on) || a.created_at.localeCompare(b.created_at);
const groupLabel = e => e.group_id ? (pdfText(Store.group(e.group_id)?.name) || "Group") : "Non-group";

/* group report: balances, who pays whom, every expense */
function pdfGroup(gid) {
  const g = Store.group(gid);
  if (!g) return;
  const list = Store.groupExpenses(gid).slice().sort(byDateAsc);
  const bills = list.filter(e => e.kind === "expense");
  const total = bills.reduce((a, e) => a + e.amount, 0);
  const nets = Store.groupNets(gid);
  const ids = [...new Set([...Store.groupMembers(gid), ...Object.keys(nets)])];
  const debts = Store.groupDebts(gid);
  return buildPdf({
    filename: `${g.name}-report`, title: g.name,
    subtitle: `Group report  ·  ${Store.groupMembers(gid).length} people  ·  ${list.length ? `${list[0].spent_on} to ${list[list.length - 1].spent_on}` : "no expenses yet"}`,
    boxes: [["Total spending", pdfMoney(total)], ["Expenses", String(bills.length)], ["Payments recorded", String(list.length - bills.length)]],
    sections: [
      { heading: "Balances", head: ["Person", "Paid", "Share of expenses", "Balance"], body: ids.map(u => {
          const paid = bills.filter(e => e.paid_by === u).reduce((a, e) => a + e.amount, 0);
          const share = bills.reduce((a, e) => a + ((Store.sharesOf(e.id).find(s => s.user_id === u) || {}).owed || 0), 0);
          const n = nets[u] || 0;
          return [pdfName(u), pdfMoney(paid), pdfMoney(share), Math.abs(n) < 0.01 ? "Settled up" : (n > 0 ? "Gets back " : "Owes ") + pdfMoney(n)];
        }) },
      { heading: `Who pays whom${g.simplify_debts ? " (simplified)" : ""}`, head: ["From", "To", "Amount"],
        body: debts.map(d => [pdfName(d.from), pdfName(d.to), pdfMoney(d.amt)]), empty: "Everyone is settled up" },
      { heading: "All expenses and payments", striped: true, head: ["Date", "Description", "Paid by", "Amount", "Split between"],
        columnStyles: { 0: { cellWidth: 58 }, 3: { cellWidth: 74, halign: "right" } },
        body: list.map(e => {
          const sh = Store.sharesOf(e.id);
          if (e.kind === "payment") return [e.spent_on, "Payment", pdfName(e.paid_by), pdfMoney(e.amount), "to " + pdfName((sh[0] || {}).user_id)];
          return [e.spent_on, pdfText(e.description) + `\n${catOf(e.category).name}` + (e.notes ? `\nNote: ${pdfText(e.notes).slice(0, 120)}` : ""),
            pdfName(e.paid_by), pdfMoney(e.amount), sh.map(s => `${pdfName(s.user_id)}: ${pdfMoney(s.owed)}`).join("\n")];
        }) }
    ]
  });
}

/* my personal report: my balances with everyone + every expense I'm part of */
function pdfMine() {
  const me = Store.me.id, t = Store.totals();
  const mine = Store.live().filter(e => e.paid_by === me || Store.sharesOf(e.id).some(s => s.user_id === me)).sort(byDateAsc);
  const bills = mine.filter(e => e.kind === "expense");
  const myShare = bills.reduce((a, e) => a + ((Store.sharesOf(e.id).find(s => s.user_id === me) || {}).owed || 0), 0);
  const people = Store.people().map(u => [u, Store.friendBalance(u)]).filter(([, b]) => Math.abs(b) >= 0.01).sort((a, b) => b[1] - a[1]);
  const fx = e => { const v = Store.myEffect(e); return Math.abs(v) < 0.01 ? "Settled" : e.kind === "payment" ? (v > 0 ? "+ " : "- ") + pdfMoney(v) : (v > 0 ? "You lent " : "You borrowed ") + pdfMoney(v); };
  return buildPdf({
    filename: `SplitExPro-${pdfName(me)}-report`, title: `${pdfName(me)} - my expenses`,
    subtitle: `Personal report  ·  ${mine.length ? `${mine[0].spent_on} to ${mine[mine.length - 1].spent_on}` : "no expenses yet"}`,
    boxes: [["You are owed", pdfMoney(t.owed), "pos"], ["You owe", pdfMoney(t.owe), "neg"], ["Your total share", pdfMoney(myShare)]],
    sections: [
      { heading: "Balances with people", head: ["Person", "Balance", "Where"], empty: "You are all settled up",
        body: people.map(([u, b]) => [pdfName(u), (b > 0 ? "Owes you " : "You owe ") + pdfMoney(b),
          Store.friendBreakdown(u).map(x => `${x.group_id ? pdfText(Store.group(x.group_id)?.name) : "Non-group"}: ${x.bal > 0 ? "+" : "-"}${pdfMoney(x.bal)}`).join("\n")]) },
      { heading: "Expenses and payments you are part of", striped: true, head: ["Date", "Description", "Group", "Paid by", "Total", "Your share", "For you"],
        columnStyles: { 0: { cellWidth: 56 }, 4: { halign: "right" }, 5: { halign: "right" } },
        body: mine.map(e => {
          const share = (Store.sharesOf(e.id).find(s => s.user_id === me) || {}).owed || 0;
          const desc = e.kind === "payment" ? `Payment to ${pdfName((Store.sharesOf(e.id)[0] || {}).user_id)}` : pdfText(e.description) + `\n${catOf(e.category).name}`;
          return [e.spent_on, desc, groupLabel(e), pdfName(e.paid_by), pdfMoney(e.amount), e.kind === "payment" ? "-" : pdfMoney(share), fx(e)];
        }) }
    ]
  });
}

/* report with one friend: balance per group + shared expenses */
function pdfFriend(fid) {
  const me = Store.me.id, b = Store.friendBalance(fid);
  const inv = (e, u) => e.paid_by === u || Store.sharesOf(e.id).some(s => s.user_id === u);
  const shared = Store.live().filter(e => inv(e, me) && inv(e, fid)).sort(byDateAsc);
  const shareOf = (e, u) => (Store.sharesOf(e.id).find(s => s.user_id === u) || {}).owed || 0;
  return buildPdf({
    filename: `SplitExPro-${pdfName(me)}-and-${pdfName(fid)}`, title: `${pdfName(me)} & ${pdfName(fid)}`,
    subtitle: `Shared expenses report  ·  ${shared.length ? `${shared[0].spent_on} to ${shared[shared.length - 1].spent_on}` : "no shared expenses yet"}`,
    boxes: [["Balance", Math.abs(b) < 0.01 ? "Settled up" : (b > 0 ? `${pdfName(fid)} owes you ` : `You owe ${pdfName(fid)} `) + pdfMoney(b), b > 0 ? "pos" : b < 0 ? "neg" : ""],
            ["Shared items", String(shared.length)]],
    sections: [
      { heading: "Balance by group", head: ["Where", "Balance"], empty: "You are settled up",
        body: Store.friendBreakdown(fid).map(x => [x.group_id ? pdfText(Store.group(x.group_id)?.name) : "Non-group", (x.bal > 0 ? "Owes you " : "You owe ") + pdfMoney(x.bal)]) },
      { heading: "Shared expenses and payments", striped: true, head: ["Date", "Description", "Group", "Paid by", "Total", `${pdfName(fid)}'s share`, "Your share"],
        columnStyles: { 0: { cellWidth: 56 }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" } },
        body: shared.map(e => e.kind === "payment"
          ? [e.spent_on, `Payment to ${pdfName((Store.sharesOf(e.id)[0] || {}).user_id)}`, groupLabel(e), pdfName(e.paid_by), pdfMoney(e.amount), "-", "-"]
          : [e.spent_on, pdfText(e.description), groupLabel(e), pdfName(e.paid_by), pdfMoney(e.amount), pdfMoney(shareOf(e, fid)), pdfMoney(shareOf(e, me))]) }
    ]
  });
}

/* ---------- profile photo + private details ---------- */
async function squareJpeg(file, size = 256) {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Could not read image")); i.src = URL.createObjectURL(file); });
  const s = Math.min(img.width, img.height), c = document.createElement("canvas");
  c.width = c.height = size;
  c.getContext("2d").drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
  URL.revokeObjectURL(img.src);
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error("Could not read image")), "image/jpeg", 0.85));
}
async function uploadAvatar(file) {
  if (!file) return;
  try {
    SX.toast("Uploading photo…");
    const blob = await squareJpeg(file);
    const me = Store.me.id, path = `${me}/${Date.now()}.jpg`;
    const { error } = await db.storage.from("avatars").upload(path, blob, { contentType: "image/jpeg", upsert: true });
    if (error) throw error;
    const url = db.storage.from("avatars").getPublicUrl(path).data.publicUrl;
    const old = Store.p(me)?.avatar_url;
    const r = await db.from("profiles").update({ avatar_url: url }).eq("id", me);
    if (r.error) throw r.error;
    if (old && old.includes("/avatars/")) db.storage.from("avatars").remove([old.split("/avatars/")[1]]).catch(() => {});
    SX.toast("Photo updated ✓");
    await Store.load();
  } catch (e) { SX.toast(SX.cleanError(e), "err"); }
}
async function removeAvatar() {
  const me = Store.me.id, old = Store.p(me)?.avatar_url;
  const r = await db.from("profiles").update({ avatar_url: null }).eq("id", me);
  if (r.error) return SX.toast(r.error.message, "err");
  if (old && old.includes("/avatars/")) db.storage.from("avatars").remove([old.split("/avatars/")[1]]).catch(() => {});
  await Store.load();
}
function editDetails() {
  const pv = Store.private || {};
  Sheet.open("Mobile & city", `
    <p class="small muted" style="margin-top:0">🔒 Private: only you can see these. Friends and the admin can't.</p>
    <div class="field"><label>Mobile</label><input id="pvPhone" type="tel" inputmode="tel" maxlength="20" value="${esc(pv.phone || "")}"></div>
    <div class="field"><label>City</label><input id="pvCity" maxlength="60" value="${esc(pv.city || "")}"></div>`,
    `<button class="btn grow" data-x>Cancel</button><button class="btn primary grow" id="pvSave">Save</button>`, el => {
      el.querySelector("[data-x]").onclick = () => Sheet.close();
      el.querySelector("#pvSave").onclick = async () => {
        const phone = el.querySelector("#pvPhone").value.trim(), city = el.querySelector("#pvCity").value.trim();
        if (phone && !/^[+0-9 ()-]{7,20}$/.test(phone)) return SX.toast("Mobile number looks wrong", "err");
        const { error } = await db.from("profile_private").upsert({ id: Store.me.id, phone: phone || null, city: city || null, updated_at: new Date().toISOString() });
        if (error) return SX.toast(error.message, "err");
        Sheet.close(); SX.toast("Saved ✓"); await Store.load();
      };
    });
}

/* ---------- delete my account ---------- */
function deleteAccount() {
  const t = Store.totals();
  if (t.owe >= 0.01 || t.owed >= 0.01) {
    return Forms.confirm("Settle up first", `You still owe <b>${SX.money(t.owe)}</b> and are owed <b>${SX.money(t.owed)}</b>.
      Settle all balances, then you can delete your account.`, "Go to dashboard", async () => { location.hash = "#/"; }, false);
  }
  Sheet.open("Delete my account", `
    <p style="margin-top:0">This permanently deletes your login. You will:</p>
    <ul class="small" style="padding-left:18px;margin:0 0 12px">
      <li>leave all your groups (groups you created go to another member)</li>
      <li>lose your friends list and comments</li>
      <li>show as <b>"Deleted user"</b> on old, settled expenses</li></ul>
    <p class="small muted">This cannot be undone. Type <b>DELETE</b> to confirm.</p>
    <input id="delTxt" placeholder="DELETE" autocomplete="off">`,
    `<button class="btn grow" data-x>Cancel</button><button class="btn warn grow" id="delOk" disabled>Delete forever</button>`, el => {
      const ok = el.querySelector("#delOk");
      el.querySelector("[data-x]").onclick = () => Sheet.close();
      el.querySelector("#delTxt").oninput = e => ok.disabled = e.target.value.trim() !== "DELETE";
      ok.onclick = async () => {
        ok.disabled = true; ok.textContent = "Deleting…";
        try {
          await rpc("delete_my_account", {});
          Sheet.closeAll();
          Store.unsubscribe();
          await db.auth.signOut().catch(() => {});
          try { localStorage.removeItem("theme"); } catch (e) {}
          history.replaceState(null, "", location.pathname);
          App.session(null);
          SX.toast("Your account was deleted. Bye 👋");
        } catch (e) {
          SX.toast(SX.cleanError(e), "err");
          ok.disabled = false; ok.textContent = "Delete forever";
        }
      };
    });
}

/* ---------- install prompt (Android Chrome) ---------- */
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); App.installPrompt = e; });
App.install = async () => { if (!App.installPrompt) return; App.installPrompt.prompt(); App.installPrompt = null; App.render(); };

/* ---------- start ---------- */
Store.onChange(() => App.render());
window.addEventListener("hashchange", () => { Sheet.closeAll(); App.applyRoute(); window.scrollTo(0, 0); });

(function start() {
  if (!SX.configured) { show("setupView"); return; }
  db.auth.onAuthStateChange((event, session) => {
    setTimeout(() => {
      if (event === "PASSWORD_RECOVERY") { show("resetView"); return; }
      if (!$("resetView").classList.contains("hidden") && session) return;
      App.session(session);
    }, 0);
  });
})();
