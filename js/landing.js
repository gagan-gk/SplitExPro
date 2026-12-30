/* =================================================================
   Home page (shown at the site root, before login) + Quick split
   that works without an account. Visits are counted anonymously.
   ================================================================= */
const Landing = {
  tracked: {},

  visitorId() {
    try {
      let v = localStorage.getItem("sxVisitor");
      if (!v || !/^[A-Za-z0-9]{16,40}$/.test(v)) {
        const a = new Uint8Array(12);
        crypto.getRandomValues(a);
        v = Array.from(a, b => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[b % 62]).join("") + Date.now().toString(36);
        localStorage.setItem("sxVisitor", v);
      }
      return v;
    } catch (e) { return null; }
  },

  // anonymous count for the admin dashboard: a random id, no name, email or IP
  track(page, { once = true } = {}) {
    if (!SX.db || (once && this.tracked[page])) return;
    this.tracked[page] = true;
    const v = this.visitorId();
    if (v) SX.db.rpc("track_visit", { p_visitor: v, p_page: page }).then(() => {}, () => {});
  },

  apkUrl() {
    if (SX.cfg.APK_URL) return SX.cfg.APK_URL;
    const m = String(SX.cfg.SITE_URL || location.href).match(/^https:\/\/([^.]+)\.github\.io\/([^/#?]+)/);
    return m ? `https://github.com/${m[1]}/${m[2]}/releases/tag/android-latest` : null;
  },

  show(loggedIn) {
    show("landingView");
    this.render(loggedIn);
    this.track("home");
    document.title = "SplitExPro – split bills with friends, free";
  },

  render(loggedIn) {
    const apk = this.apkUrl();
    const cta = loggedIn
      ? `<a class="btn primary lg" href="#/">Open my dashboard →</a>`
      : `<a class="btn primary lg" href="#/signup">Create a free account</a><a class="btn lg" href="#/login">Log in</a>`;
    const features = [
      ["👥", "Groups and friends", "Make a group for a trip, your flat or office lunches. Add people by email or send an invite link."],
      ["➗", "Four ways to split", "Equally, exact amounts, percentages or shares. The app checks that the split adds up."],
      ["💸", "Settle up simply", "See who owes whom. Simplify debts finds the fewest payments, then record them in one tap."],
      ["🔄", "Live on every device", "Add an expense on your phone and it appears on your friend's phone and your laptop instantly."],
      ["🧾", "Receipts and notes", "Attach a photo of the bill, add notes, choose a category and comment on any expense."],
      ["📄", "PDF and Excel reports", "Download a report for a group, for one friend or for yourself. Export groups to Excel."],
      ["📊", "Charts", "Spending by category and by month, for the whole group or just your share."],
      ["🔒", "Private by design", "Only people in your groups see your expenses. Not even the app admin can read them."]
    ];
    const faq = [
      ["Is it free?", "Yes. SplitExPro runs on free plans and shows no ads."],
      ["Do my friends need an account?", "To share a group, yes: each person signs up with their own email so they can see their balances. The Quick split above works without any account."],
      ["Who can see my expenses?", "Only the people in that group, or the friend you split with. The admin sees only anonymous totals such as how many people use the app."],
      ["Is my password safe?", "Passwords are stored only as one-way hashes by Supabase Auth. Nobody can read them, not even the admin."],
      ["Does it work on my phone?", "Yes. Open the site in Chrome and choose Install app, or download the Android app below."],
      ["Can I delete my account?", "Yes, from Account → Delete my account, once all your balances are settled."]
    ];
    $("landingView").innerHTML = `
      <header class="lp-nav">
        <a class="brand" href="#"><div class="brand-logo"><img src="icons/logo.png" alt=""></div>SplitExPro</a>
        <nav class="lp-links"><a href="#features" data-scroll>Features</a><a href="#how" data-scroll>How it works</a>
          <a href="#quick" data-scroll>Quick split</a><a href="#faq" data-scroll>FAQ</a></nav>
        <div class="row">${loggedIn ? `<a class="btn primary sm" href="#/">Open app</a>`
          : `<a class="btn ghost sm" href="#/login">Log in</a><a class="btn primary sm" href="#/signup">Sign up</a>`}</div>
      </header>

      <section class="lp-hero">
        <div class="lp-hero-text">
          <h1>Split bills with friends.<br><span class="lp-grad">Skip the awkward maths.</span></h1>
          <p class="lp-lead">SplitExPro keeps track of shared expenses for trips, flatmates and friends. Everyone sees the same balances, live, on every phone.</p>
          <div class="lp-cta">${cta}</div>
          <p class="small muted">Free · No ads · Works on web and Android · <a href="#quick" data-scroll>Try it without an account ↓</a></p>
        </div>
        <div class="lp-hero-art" aria-hidden="true">
          <div class="lp-phone">
            <div class="lp-ph-top"><b>🏖️ Goa Trip</b><span class="sync"><span class="dot live"></span>Synced</span></div>
            <div class="lp-ph-card"><div class="pos">Ravi owes you <b>₹1,300</b></div><div class="neg">You owe Sita <b>₹450</b></div></div>
            <div class="lp-ph-row"><span class="cat">🏨</span><div class="grow"><b>Hotel</b><div class="small muted">You paid ₹6,000</div></div><div class="amt pos small">you lent<b>₹4,500</b></div></div>
            <div class="lp-ph-row"><span class="cat">🍽️</span><div class="grow"><b>Dinner</b><div class="small muted">Ravi paid ₹1,200</div></div><div class="amt neg small">you borrowed<b>₹300</b></div></div>
            <div class="lp-ph-row"><span class="cat">🚕</span><div class="grow"><b>Cab to airport</b><div class="small muted">Sita paid ₹900</div></div><div class="amt neg small">you borrowed<b>₹450</b></div></div>
            <div class="lp-ph-btn">＋ Add expense</div>
          </div>
        </div>
      </section>

      <section class="lp-sec" id="features">
        <h2>Everything a shared wallet needs</h2>
        <div class="lp-grid">${features.map(([i, t, d]) => `<div class="card pad lp-feat"><div class="lp-ico">${i}</div><b>${t}</b><p class="small muted">${d}</p></div>`).join("")}</div>
      </section>

      <section class="lp-sec" id="how">
        <h2>How it works</h2>
        <ol class="lp-steps">
          <li><b>Sign up</b><span class="small muted">Name, email and a password. That's it.</span></li>
          <li><b>Make a group</b><span class="small muted">Add friends by email or share the invite link.</span></li>
          <li><b>Add expenses</b><span class="small muted">Who paid, how much, and how to split it.</span></li>
          <li><b>Settle up</b><span class="small muted">See who owes whom and record payments.</span></li>
        </ol>
      </section>

      <section class="lp-sec" id="quick">
        <h2>Quick split <span class="badge">no account needed</span></h2>
        <p class="muted">Type who paid what. We work out an equal share and the fewest payments to settle. Nothing is saved.</p>
        <div class="card pad lp-quick">
          <div id="qsRows"></div>
          <div class="row" style="margin-top:8px;flex-wrap:wrap"><button class="btn sm" id="qsAdd">＋ Add person</button><button class="btn sm ghost" id="qsReset">Reset</button></div>
          <div id="qsOut" class="lp-qs-out"></div>
        </div>
      </section>

      <section class="lp-sec" id="install">
        <h2>Get the app</h2>
        <div class="lp-grid two-col">
          <div class="card pad"><div class="lp-ico">📲</div><b>Install from your browser</b>
            <p class="small muted">On Android, open this site in Chrome and tap <b>⋮ → Install app</b>. On iPhone, tap Share → <b>Add to Home Screen</b>.</p>
            ${App.installPrompt ? `<button class="btn primary sm" onclick="App.install()">Install now</button>` : ""}</div>
          <div class="card pad"><div class="lp-ico">🤖</div><b>Android app (APK)</b>
            <p class="small muted">Download the latest build and open it on your phone. Allow "install unknown apps" once.</p>
            ${apk ? `<a class="btn sm" href="${SX.esc(apk)}" target="_blank" rel="noopener">Download APK</a>` : ""}</div>
        </div>
      </section>

      <section class="lp-sec" id="faq">
        <h2>Questions</h2>
        <div class="lp-faq">${faq.map(([q, a]) => `<details class="card"><summary>${q}</summary><p class="muted">${a}</p></details>`).join("")}</div>
      </section>

      <section class="lp-sec lp-final">
        <h2>Ready for your next trip?</h2>
        <div class="lp-cta" style="justify-content:center">${cta}</div>
      </section>

      <footer class="lp-foot small muted">
        <div class="brand" style="font-size:15px"><div class="brand-logo" style="width:24px;height:24px"><img src="icons/logo.png" alt=""></div>SplitExPro</div>
        <span>Free and open source · Your data stays private</span>
        <span>${loggedIn ? `<a href="#/">Open app</a>` : `<a href="#/login">Log in</a> · <a href="#/signup">Sign up</a>`}</span>
      </footer>`;

    $("landingView").querySelectorAll("[data-scroll]").forEach(a => a.onclick = e => {
      e.preventDefault();
      const t = document.getElementById(a.getAttribute("href").slice(1));
      if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    this.quickInit();
  },

  /* ---------- Quick split (local only) ---------- */
  qs: null,
  quickInit() {
    if (!this.qs) this.qs = [{ name: "", paid: "" }, { name: "", paid: "" }, { name: "", paid: "" }];
    $("qsAdd").onclick = () => { if (this.qs.length < 20) { this.qs.push({ name: "", paid: "" }); this.quickRows(); } };
    $("qsReset").onclick = () => { this.qs = null; this.quickInit(); };
    this.quickRows();
  },
  quickRows() {
    $("qsRows").innerHTML = this.qs.map((p, i) => `
      <div class="lp-qs-row">
        <input data-i="${i}" data-k="name" maxlength="30" placeholder="Person ${i + 1}" value="${SX.esc(p.name)}">
        <input data-i="${i}" data-k="paid" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Paid ₹" value="${SX.esc(p.paid)}">
        ${this.qs.length > 2 ? `<button class="icon-btn" data-del="${i}" aria-label="Remove">✕</button>` : `<span style="width:34px"></span>`}
      </div>`).join("");
    $("qsRows").querySelectorAll("input").forEach(el => el.oninput = () => { this.qs[+el.dataset.i][el.dataset.k] = el.value; this.quickCalc(); });
    $("qsRows").querySelectorAll("[data-del]").forEach(b => b.onclick = () => { this.qs.splice(+b.dataset.del, 1); this.quickRows(); });
    this.quickCalc();
  },
  quickCalc() {
    const ppl = this.qs.map((p, i) => ({ name: (p.name || "").trim() || `Person ${i + 1}`, paid: Math.max(0, +p.paid || 0) }));
    const total = SX.round2(ppl.reduce((a, p) => a + p.paid, 0));
    const out = $("qsOut");
    if (!total) { out.innerHTML = `<p class="small muted" style="margin:12px 0 0">Enter how much each person paid (0 if nothing).</p>`; return; }
    const shares = splitAmount(total, ppl.map(() => 1));
    const nets = {};
    ppl.forEach((p, i) => nets["p" + i] = SX.round2(p.paid - shares[i]));
    const pays = simplify(nets);
    const nm = k => SX.esc(ppl[+k.slice(1)].name);
    out.innerHTML = `
      <div class="lp-qs-sum"><div><div class="label">Total</div><b>${SX.money(total)}</b></div>
        <div><div class="label">Each person's share</div><b>${SX.money(shares[0])}${shares.some(s => s !== shares[0]) ? " *" : ""}</b></div>
        <div><div class="label">Payments needed</div><b>${pays.length}</b></div></div>
      ${pays.length ? `<div class="list">${pays.map(d => `<div class="item static"><b class="grow">${nm(d.from)}</b><span class="muted">pays</span><b class="grow right">${nm(d.to)}</b><b class="pos" style="min-width:96px;text-align:right">${SX.money(d.amt)}</b></div>`).join("")}</div>`
        : `<p class="pos" style="margin:12px 0 0">Everyone already paid their share 🎉</p>`}
      ${shares.some(s => s !== shares[0]) ? `<p class="small muted">* Shares differ by a paisa so the total adds up exactly.</p>` : ""}
      <p class="small muted" style="margin-top:12px">Want to save this, add more expenses and let everyone see it? <a href="#/signup">Create a free account</a> and make a group.</p>`;
    clearTimeout(this.qsTimer);
    this.qsTimer = setTimeout(() => this.track("quick_split", { once: false }), 4000);   // one count per finished calculation
  }
};
