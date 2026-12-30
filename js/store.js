/* =================================================================
   Store: loads everything the logged-in user can see, keeps it live
   with Supabase Realtime, and does all the balance maths.
   ================================================================= */
const db = SX.db;
const esc = SX.esc;
const $ = id => document.getElementById(id);

const CATEGORIES = [
  ["general", "📄", "General"], ["food", "🍽️", "Dining out"], ["groceries", "🛒", "Groceries"],
  ["drinks", "🍺", "Drinks"], ["snacks", "🍿", "Snacks"], ["taxi", "🚕", "Taxi / Auto"],
  ["fuel", "⛽", "Fuel"], ["bus", "🚌", "Bus / Train"], ["flight", "✈️", "Flight"],
  ["parking", "🅿️", "Parking"], ["hotel", "🏨", "Hotel"], ["rent", "🏠", "Rent"],
  ["electricity", "💡", "Electricity"], ["internet", "📶", "Internet / Phone"], ["water", "🚰", "Water / Gas"],
  ["household", "🧺", "Household"], ["movies", "🎬", "Movies"], ["games", "🎮", "Games"],
  ["sports", "🏸", "Sports"], ["shopping", "🛍️", "Shopping"], ["clothes", "👕", "Clothes"],
  ["gifts", "🎁", "Gifts"], ["medical", "💊", "Medical"], ["education", "📚", "Education"],
  ["other", "🧾", "Other"]
];
const CAT = Object.fromEntries(CATEGORIES.map(([k, e, n]) => [k, { emoji: e, name: n }]));
const catOf = k => CAT[k] || CAT.general;

const Store = {
  me: null,                // auth user
  profiles: new Map(),     // id -> {id,email,name,is_admin}
  groups: [],              // [{id,name,emoji,created_by,simplify_debts,join_code}]
  members: new Map(),      // group_id -> [user_id]
  friendIds: new Set(),    // explicit friends
  expenses: [],            // newest first, includes deleted
  shares: new Map(),       // expense_id -> [{user_id, owed, input}]
  comments: [],            // [{id,expense_id,user_id,body,created_at}]
  loaded: false,
  channel: null,
  reloadTimer: null,
  listeners: [],

  onChange(fn) { this.listeners.push(fn); },
  emit() { this.listeners.forEach(f => f()); },

  /* ---------- names ---------- */
  p(id) { return this.profiles.get(id); },
  name(id, { you = true, full = false } = {}) {
    if (you && id === this.me?.id) return "You";
    const p = this.p(id);
    if (!p) return "Someone";
    const n = p.name || p.email.split("@")[0];
    return full ? n : n.split(" ")[0];
  },
  avatar(id, cls = "") {
    const p = this.p(id);
    if (p && p.avatar_url) return `<img class="avatar ${cls}" src="${esc(p.avatar_url)}" alt="" loading="lazy">`;
    const n = (p && (p.name || p.email)) || "?";
    const ini = n.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join("");
    return `<div class="avatar ${cls}" style="background:${SX.color(id)}">${esc(ini)}</div>`;
  },
  group(id) { return this.groups.find(g => g.id === id); },
  groupMembers(gid) { return this.members.get(gid) || []; },

  /* every person you share anything with (explicit friend or same group) */
  friends() {
    const s = new Set(this.friendIds);
    this.groups.forEach(g => this.groupMembers(g.id).forEach(u => s.add(u)));
    s.delete(this.me.id);
    return [...s].filter(id => this.p(id)).sort((a, b) => this.name(a).localeCompare(this.name(b)));
  },

  /* ---------- loading ---------- */
  async load() {
    const all = async (q) => {
      const out = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await q().range(from, from + 999);
        if (error) throw error;
        out.push(...data);
        if (data.length < 1000) return out;
      }
    };
    setSync("busy");
    try {
      const statusP = db.rpc("track_sync");      // counts 1 request for the anonymous admin stats
      const privP = db.from("profile_private").select("phone,city").eq("id", this.me.id).maybeSingle();
      const [profiles, groups, gm, fr, exps, shares, comments] = await Promise.all([
        all(() => db.from("profiles").select("id,email,name,is_admin,avatar_url")),
        all(() => db.from("groups").select("*").order("created_at")),
        all(() => db.from("group_members").select("group_id,user_id")),
        all(() => db.from("friendships").select("user_id,friend_id").eq("user_id", this.me.id)),
        all(() => db.from("expenses").select("*").order("spent_on", { ascending: false }).order("created_at", { ascending: false })),
        all(() => db.from("expense_shares").select("expense_id,user_id,owed,input")),
        all(() => db.from("comments").select("*").order("created_at"))
      ]);
      const myGroupIds = new Set(gm.filter(r => r.user_id === this.me.id).map(r => r.group_id));
      this.profiles = new Map(profiles.map(p => [p.id, p]));
      this.groups = groups.filter(g => myGroupIds.has(g.id));          // admins can see more – keep only mine
      this.members = new Map();
      gm.filter(r => myGroupIds.has(r.group_id)).forEach(r => {
        if (!this.members.has(r.group_id)) this.members.set(r.group_id, []);
        this.members.get(r.group_id).push(r.user_id);
      });
      this.friendIds = new Set(fr.map(r => r.friend_id));
      const mine = e => (e.group_id ? myGroupIds.has(e.group_id) : true);
      this.expenses = exps.filter(mine).map(e => ({ ...e, amount: +e.amount }));
      const ids = new Set(this.expenses.map(e => e.id));
      this.shares = new Map();
      shares.filter(s => ids.has(s.expense_id)).forEach(s => {
        if (!this.shares.has(s.expense_id)) this.shares.set(s.expense_id, []);
        this.shares.get(s.expense_id).push({ user_id: s.user_id, owed: +s.owed, input: s.input == null ? null : +s.input });
      });
      // non-group expenses that don't involve me (admin view) → drop
      this.expenses = this.expenses.filter(e => e.group_id || e.paid_by === this.me.id || e.created_by === this.me.id ||
        (this.shares.get(e.id) || []).some(s => s.user_id === this.me.id));
      this.comments = comments.filter(c => ids.has(c.expense_id));
      const st = await statusP, pr = await privP;
      this.status = st.data || {};
      this.private = pr.data || {};
      this.loaded = true;
      setSync(this.channel && this.channel.state === "joined" ? "live" : "busy");
      this.emit();
    } catch (e) {
      setSync("off");
      SX.toast(SX.cleanError(e), "err");
    }
  },

  scheduleReload() {
    clearTimeout(this.reloadTimer);
    this.reloadTimer = setTimeout(() => this.load(), 300);
  },

  subscribe() {
    this.unsubscribe();
    let ch = db.channel("splitex-" + this.me.id);
    ["expenses", "expense_shares", "comments", "groups", "group_members", "friendships", "profiles"].forEach(t => {
      ch = ch.on("postgres_changes", { event: "*", schema: "public", table: t }, () => this.scheduleReload());
    });
    this.channel = ch.subscribe(status => {
      if (status === "SUBSCRIBED") { setSync("live"); }
      else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) setSync("off");
    });
  },
  unsubscribe() { if (this.channel) { db.removeChannel(this.channel); this.channel = null; } },

  /* ---------- maths ---------- */
  live() { return this.expenses.filter(e => !e.deleted_at); },
  sharesOf(id) { return this.shares.get(id) || []; },

  /* pairwise debts of one expense: [{from, to, amt}] (from owes to) */
  debtsOf(e) {
    return this.sharesOf(e.id).filter(s => s.user_id !== e.paid_by && s.owed > 0)
      .map(s => ({ from: s.user_id, to: e.paid_by, amt: s.owed }));
  },

  /* what an expense means for me: +lent / -borrowed */
  myEffect(e, uid = this.me.id) {
    const owed = (this.sharesOf(e.id).find(s => s.user_id === uid) || {}).owed || 0;
    const paid = e.paid_by === uid ? e.amount : 0;
    return SX.round2(paid - owed);
  },

  /* balance between me and another person, over expenses filter (default all) */
  pairBalance(other, list = this.live()) {
    let b = 0;
    list.forEach(e => this.debtsOf(e).forEach(d => {
      if (d.to === this.me.id && d.from === other) b += d.amt;
      if (d.from === this.me.id && d.to === other) b -= d.amt;
    }));
    return SX.round2(b);
  },

  groupExpenses(gid) { return this.live().filter(e => e.group_id === gid); },
  nonGroupExpenses() { return this.live().filter(e => !e.group_id); },

  /* net per member in a group: {uid: +owed to them / -they owe} */
  groupNets(gid) {
    const n = {};
    this.groupMembers(gid).forEach(u => n[u] = 0);
    this.groupExpenses(gid).forEach(e => {
      n[e.paid_by] = (n[e.paid_by] || 0) + e.amount;
      this.sharesOf(e.id).forEach(s => n[s.user_id] = (n[s.user_id] || 0) - s.owed);
    });
    Object.keys(n).forEach(k => n[k] = SX.round2(n[k]));
    return n;
  },

  /* who should pay whom inside a group */
  groupDebts(gid) {
    const g = this.group(gid);
    if (g && g.simplify_debts) return simplify(this.groupNets(gid));
    // plain pairwise, netted A↔B
    const m = {};
    this.groupExpenses(gid).forEach(e => this.debtsOf(e).forEach(d => {
      const k = [d.from, d.to].sort().join("|");
      const sign = d.from < d.to ? 1 : -1;      // + means first owes second
      m[k] = (m[k] || 0) + sign * d.amt;
    }));
    return Object.entries(m).map(([k, v]) => {
      const [a, b] = k.split("|");
      v = SX.round2(v);
      return v > 0 ? { from: a, to: b, amt: v } : { from: b, to: a, amt: -v };
    }).filter(d => d.amt >= 0.01).sort((x, y) => y.amt - x.amt);
  },

  /* balance with one person inside one context (group id or null = non-group).
     Groups with "simplify debts" use the simplified payments, like Splitwise. */
  contextBalance(fid, gid) {
    const me = this.me.id;
    if (gid) {
      const g = this.group(gid);
      if (g && g.simplify_debts) {
        let b = 0;
        this.groupDebts(gid).forEach(d => {
          if (d.from === fid && d.to === me) b += d.amt;
          if (d.from === me && d.to === fid) b -= d.amt;
        });
        return SX.round2(b);
      }
      return this.pairBalance(fid, this.groupExpenses(gid));
    }
    return this.pairBalance(fid, this.nonGroupExpenses());
  },

  /* per-context breakdown with one person: [{group_id|null, bal}] */
  friendBreakdown(fid) {
    const out = [];
    this.groups.forEach(g => {
      const b = this.contextBalance(fid, g.id);
      if (Math.abs(b) >= 0.01) out.push({ group_id: g.id, bal: b });
    });
    const b = this.contextBalance(fid, null);
    if (Math.abs(b) >= 0.01) out.push({ group_id: null, bal: b });
    return out;
  },

  /* total balance with one person (+ they owe me) */
  friendBalance(fid) {
    return SX.round2(this.friendBreakdown(fid).reduce((a, x) => a + x.bal, 0));
  },

  /* everyone I have (or had) money with */
  people() {
    const s = new Set(this.friends());
    this.live().forEach(e => { s.add(e.paid_by); this.sharesOf(e.id).forEach(x => s.add(x.user_id)); });
    s.delete(this.me.id);
    return [...s];
  },

  /* overall position */
  totals() {
    let owe = 0, owed = 0;
    this.people().forEach(u => { const b = this.friendBalance(u); if (b > 0) owed += b; else owe -= b; });
    return { owe: SX.round2(owe), owed: SX.round2(owed), net: SX.round2(owed - owe) };
  }
};

/* greedy debt simplification: fewest payments that settle all nets */
function simplify(nets) {
  const cred = [], debt = [];
  Object.entries(nets).forEach(([u, v]) => {
    if (v > 0.004) cred.push([u, v]); else if (v < -0.004) debt.push([u, -v]);
  });
  cred.sort((a, b) => b[1] - a[1]); debt.sort((a, b) => b[1] - a[1]);
  const out = [];
  let i = 0, j = 0;
  while (i < debt.length && j < cred.length) {
    const x = Math.min(debt[i][1], cred[j][1]);
    if (x >= 0.01) out.push({ from: debt[i][0], to: cred[j][0], amt: SX.round2(x) });
    debt[i][1] -= x; cred[j][1] -= x;
    if (debt[i][1] < 0.005) i++;
    if (cred[j][1] < 0.005) j++;
  }
  return out;
}

/* split an amount into exact paise so it always adds up */
function splitAmount(total, weights) {
  const paise = Math.round(total * 100);
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const raw = weights.map(w => paise * w / sum);
  const base = raw.map(Math.floor);
  let left = paise - base.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - base[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { base[i]++; left--; } });
  return base.map(p => p / 100);
}

function setSync(state) {
  document.querySelectorAll(".sync").forEach(el => {
    el.innerHTML = `<span class="dot ${state === "off" ? "" : state}"></span>${
      state === "live" ? "Synced" : state === "busy" ? "Syncing…" : "Offline"}`;
  });
  Store.syncState = state;
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && Store.me) {
    Store.load();
    if (!Store.channel || Store.channel.state !== "joined") Store.subscribe();
  }
});
window.addEventListener("online", () => { if (Store.me) { Store.load(); Store.subscribe(); } });
window.addEventListener("offline", () => setSync("off"));

/* ================= AUTH ================= */
const Auth = {
  m: "login",
  mode(m) {
    this.m = m;
    $("tabLogin").classList.toggle("on", m === "login");
    $("tabSignup").classList.toggle("on", m === "signup");
    document.querySelectorAll(".signup-only").forEach(el => el.classList.toggle("hidden", m !== "signup"));
    $("authBtn").textContent = m === "login" ? "Log in" : "Create account";
    $("authPass").autocomplete = m === "login" ? "current-password" : "new-password";
    this.msg("");
  },
  msg(t, ok) { $("authMsg").className = "small " + (ok ? "pos" : "neg"); $("authMsg").textContent = t; },
  async submit() {
    const email = $("authEmail").value.trim(), password = $("authPass").value;
    $("authBtn").disabled = true;
    try {
      if (this.m === "login") {
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else {
        const name = $("authName").value.trim();
        const phone = $("authPhone").value.trim(), city = $("authCity").value.trim();
        if (name.length < 2) throw new Error("Please enter your full name");
        if (phone && !/^[+0-9 ()-]{7,20}$/.test(phone)) throw new Error("Mobile number looks wrong");
        if (password !== $("authPass2").value) throw new Error("Passwords don't match");
        if (!$("authAgree").checked) throw new Error("Please accept the terms to continue");
        const { data, error } = await db.auth.signUp({
          email, password, options: { emailRedirectTo: SX.siteUrl(), data: { name, phone, city } }
        });
        if (error) throw error;
        if (!data.session) { this.mode("login"); this.msg("Account created! Open the confirmation email, then log in.", true); }
      }
    } catch (e) {
      const m = SX.cleanError(e);
      this.msg(/database error saving new user|SIGNUPS_CLOSED/i.test(m) ? "New sign-ups are closed right now. Please try later." : m);
    }
    finally { $("authBtn").disabled = false; }
  },
  async forgot() {
    const email = $("authEmail").value.trim();
    if (!email) return this.msg("Type your email above first.");
    const { error } = await db.auth.resetPasswordForEmail(email, { redirectTo: SX.siteUrl() });
    error ? this.msg(error.message) : this.msg("Reset link sent. Check your email.", true);
  },
  async saveNewPassword() {
    const password = $("newPass").value;
    if (password.length < 6) return SX.toast("Use at least 6 characters", "err");
    const { error } = await db.auth.updateUser({ password });
    if (error) return SX.toast(error.message, "err");
    SX.toast("Password updated");
    history.replaceState(null, "", location.pathname + "#/");
    Store.me = null;
    const { data } = await db.auth.getSession();
    App.session(data.session);
  },
  async logout() {
    Store.unsubscribe();
    history.replaceState(null, "", location.pathname);   // back to the home page
    await db.auth.signOut();
  }
};
