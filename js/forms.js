/* =================================================================
   Sheets (bottom sheet on phone, dialog on desktop) and all forms
   ================================================================= */
const Sheet = {
  stack: [],
  open(title, body, foot, onMount) {
    const bd = document.createElement("div");
    bd.className = "backdrop";
    bd.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">
      <div class="sheet-head"><h3>${title}</h3><button class="icon-btn" aria-label="Close" data-close>✕</button></div>
      <div class="sheet-body">${body}</div>${foot ? `<div class="sheet-foot">${foot}</div>` : ""}</div>`;
    bd.addEventListener("mousedown", e => { if (e.target === bd) Sheet.close(); });
    bd.querySelector("[data-close]").onclick = () => Sheet.close();
    document.body.appendChild(bd);
    this.stack.push(bd);
    if (onMount) onMount(bd);
    const f = bd.querySelector("[autofocus]");
    if (f && matchMedia("(min-width: 768px)").matches) setTimeout(() => f.focus(), 50);
    return bd;
  },
  close() { const el = this.stack.pop(); if (el) el.remove(); },
  closeAll() { while (this.stack.length) this.close(); }
};
document.addEventListener("keydown", e => { if (e.key === "Escape" && Sheet.stack.length) Sheet.close(); });

async function rpc(fn, args) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw error;
  return data;
}

function today() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/* resize a photo before upload so it stays small (free storage = 1 GB) */
function compressImage(file, max = 1600, q = 0.75) {
  return new Promise((res, rej) => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      c.toBlob(b => b ? res(b) : rej(new Error("Could not read image")), "image/jpeg", q);
      URL.revokeObjectURL(img.src);
    };
    img.onerror = () => rej(new Error("Could not read image"));
    img.src = URL.createObjectURL(file);
  });
}

const Forms = {
  /* ================= ADD / EDIT EXPENSE ================= */
  expense(opts = {}) {
    const me = Store.me.id;
    const editing = opts.id ? Store.expenses.find(e => e.id === opts.id) : null;
    const route = App.route();
    const st = {
      id: editing?.id || null,
      group_id: editing ? editing.group_id : (opts.group_id !== undefined ? opts.group_id : (["group", "groupSettings", "groupCharts"].includes(route.name) ? route.id : null)),
      friends: new Set(),
      description: editing?.description || "",
      amount: editing?.amount || "",
      category: editing?.category || "general",
      spent_on: editing?.spent_on || today(),
      paid_by: editing?.paid_by || me,
      split_type: editing?.split_type || "equal",
      notes: editing?.notes || "",
      receipt_path: editing?.receipt_path || null,
      receiptBlob: null,
      inc: new Set(), vals: {}
    };
    if (!editing && st.group_id && !Store.group(st.group_id)) st.group_id = null;
    if (editing) {
      Store.sharesOf(editing.id).forEach(s => {
        st.inc.add(s.user_id);
        st.vals[s.user_id] = s.input ?? s.owed;
        if (!editing.group_id && s.user_id !== me) st.friends.add(s.user_id);
      });
      if (!editing.group_id && editing.paid_by !== me) st.friends.add(editing.paid_by);
    } else if (opts.friend_id || route.name === "friend") {
      st.friends.add(opts.friend_id || route.id);
    }

    const pool = () => st.group_id
      ? Store.groupMembers(st.group_id).slice().sort((a, b) => (a === me ? -1 : b === me ? 1 : Store.name(a).localeCompare(Store.name(b))))
      : [me, ...st.friends];

    const groupOpts = `<option value="">No group – just friends</option>` +
      Store.groups.map(g => `<option value="${g.id}">${esc(g.emoji)} ${esc(g.name)}</option>`).join("");

    const body = `
      <div class="field"><label>With</label>
        <select id="xGroup">${groupOpts}</select></div>
      <div class="field" id="xFriendsWrap"><label>Friends in this expense</label><div class="chips" id="xFriends"></div></div>
      <div class="field"><label>Description</label>
        <input id="xDesc" maxlength="120" placeholder="e.g. Dinner at Paradise" value="${esc(st.description)}" autofocus></div>
      <div class="two">
        <div class="field"><label>Amount (₹)</label>
          <input id="xAmt" class="amount-input" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${st.amount}"></div>
        <div class="field"><label>Date</label><input id="xDate" type="date" value="${st.spent_on}"></div>
      </div>
      <div class="field"><label>Category</label>
        <button type="button" class="btn block" id="xCatBtn" style="justify-content:flex-start"></button>
        <div class="cat-grid hidden" id="xCats" style="margin-top:8px">${CATEGORIES.map(([k, e, n]) =>
          `<div class="cat-opt" data-cat="${k}"><span>${e}</span>${n}</div>`).join("")}</div></div>
      <div class="field"><label>Paid by</label><select id="xPaid"></select></div>
      <div class="field"><label>Split</label>
        <div class="seg" id="xSplitSeg">
          <button type="button" data-t="equal">Equally</button><button type="button" data-t="exact">Exact ₹</button>
          <button type="button" data-t="percent">%</button><button type="button" data-t="shares">Shares</button></div>
        <div id="xSplit" style="margin-top:8px"></div><div class="split-foot" id="xSplitFoot"></div></div>
      <div class="field"><label>Notes</label><textarea id="xNotes" maxlength="2000" placeholder="Optional">${esc(st.notes)}</textarea></div>
      <div class="field"><label>Receipt photo</label>
        <input id="xFile" type="file" accept="image/*">
        <div id="xRec"></div></div>`;
    const foot = `<button class="btn grow" data-close-btn>Cancel</button><button class="btn primary grow" id="xSave">${editing ? "Save changes" : "Save"}</button>`;

    Sheet.open(editing ? "Edit expense" : "Add expense", body, foot, el => {
      const q = s => el.querySelector(s);
      q("[data-close-btn]").onclick = () => Sheet.close();
      q("#xGroup").value = st.group_id || "";

      const renderFriends = () => {
        q("#xFriendsWrap").classList.toggle("hidden", !!st.group_id);
        const fl = Store.friends();
        q("#xFriends").innerHTML = fl.length ? fl.map(f =>
          `<span class="chip ${st.friends.has(f) ? "on" : ""}" data-f="${f}">${Store.avatar(f, "sm")}${esc(Store.name(f, { full: true }))}</span>`).join("")
          : `<span class="muted small">No friends yet. Add a friend first from the Friends tab.</span>`;
        q("#xFriends").querySelectorAll("[data-f]").forEach(c => c.onclick = () => {
          const f = c.dataset.f;
          st.friends.has(f) ? st.friends.delete(f) : st.friends.add(f);
          if (st.friends.has(f)) st.inc.add(f); else st.inc.delete(f);
          renderFriends(); renderPeople();
        });
      };
      const renderCat = () => {
        const c = catOf(st.category);
        q("#xCatBtn").innerHTML = `<span style="font-size:20px">${c.emoji}</span> ${c.name}`;
        q("#xCats").querySelectorAll(".cat-opt").forEach(o => o.classList.toggle("on", o.dataset.cat === st.category));
      };
      q("#xCatBtn").onclick = () => q("#xCats").classList.toggle("hidden");
      q("#xCats").querySelectorAll(".cat-opt").forEach(o => o.onclick = () => { st.category = o.dataset.cat; renderCat(); q("#xCats").classList.add("hidden"); });

      const amt = () => SX.round2(+q("#xAmt").value || 0);

      const renderPeople = () => {
        const ppl = pool();
        if (!ppl.includes(st.paid_by)) st.paid_by = me;
        q("#xPaid").innerHTML = ppl.map(u => `<option value="${u}">${esc(Store.name(u, { full: true }))}</option>`).join("");
        q("#xPaid").value = st.paid_by;
        if (!editing && st.split_type === "equal" && !st.touched) ppl.forEach(u => st.inc.add(u));
        renderSplit();
      };

      const compute = () => {
        const ppl = pool(), total = amt(), t = st.split_type;
        let rows = [], ok = true, msg = "";
        if (t === "equal") {
          const inc = ppl.filter(u => st.inc.has(u));
          const parts = splitAmount(total, inc.map(() => 1));
          rows = inc.map((u, i) => ({ user_id: u, owed: parts[i], input: null }));
          ok = inc.length > 0;
          msg = inc.length ? `${SX.money(inc.length ? total / inc.length : 0)} / person` : "Select at least one person";
        } else if (t === "exact") {
          rows = ppl.map(u => ({ user_id: u, owed: SX.round2(+st.vals[u] || 0), input: +st.vals[u] || 0 })).filter(r => r.owed > 0);
          const left = SX.round2(total - rows.reduce((a, r) => a + r.owed, 0));
          ok = Math.abs(left) < 0.01 && rows.length > 0;
          msg = ok ? `✓ ${SX.money(total)} assigned` : `${SX.money(left)} ${left > 0 ? "left" : "too much"}`;
        } else if (t === "percent") {
          const inc = ppl.filter(u => +st.vals[u] > 0);
          const pct = inc.map(u => +st.vals[u]);
          const sum = SX.round2(pct.reduce((a, b) => a + b, 0));
          const parts = splitAmount(total, pct);
          rows = inc.map((u, i) => ({ user_id: u, owed: parts[i], input: pct[i] }));
          ok = Math.abs(sum - 100) < 0.01;
          msg = ok ? "✓ 100%" : `${SX.round2(100 - sum)}% ${sum < 100 ? "left" : "too much"}`;
        } else {
          const inc = ppl.filter(u => +st.vals[u] > 0);
          const sh = inc.map(u => +st.vals[u]);
          const parts = splitAmount(total, sh);
          rows = inc.map((u, i) => ({ user_id: u, owed: parts[i], input: sh[i] }));
          ok = rows.length > 0;
          msg = ok ? `${sh.reduce((a, b) => a + b, 0)} shares total` : "Give at least one share";
        }
        return { rows, ok: ok && total > 0, msg };
      };

      const renderSplit = () => {
        const ppl = pool(), t = st.split_type;
        q("#xSplitSeg").querySelectorAll("button").forEach(b => b.classList.toggle("on", b.dataset.t === t));
        const r = compute();
        const owedOf = u => (r.rows.find(x => x.user_id === u) || {}).owed || 0;
        q("#xSplit").innerHTML = ppl.map(u => {
          const nm = `${Store.avatar(u, "sm")}<span class="grow ellipsis">${esc(Store.name(u, { full: true }))}</span>`;
          if (t === "equal") return `<label class="split-row">${nm}<span class="muted small">${st.inc.has(u) ? SX.money(owedOf(u)) : ""}</span>
            <input type="checkbox" data-u="${u}" ${st.inc.has(u) ? "checked" : ""}></label>`;
          const unit = t === "exact" ? "₹" : t === "percent" ? "%" : "×";
          const v = st.vals[u] ?? (t === "shares" ? "" : "");
          return `<div class="split-row">${nm}${t !== "exact" ? `<span class="muted small" data-o="${u}">${owedOf(u) ? SX.money(owedOf(u)) : ""}</span>` : ""}
            <span class="muted small">${unit}</span><input type="number" inputmode="decimal" step="${t === "shares" ? 1 : 0.01}" min="0" data-u="${u}" value="${v}" placeholder="0"></div>`;
        }).join("");
        q("#xSplitFoot").innerHTML = `<span class="${r.ok ? "pos" : "neg"}">${esc(r.msg)}</span>`;
        q("#xSplit").querySelectorAll("input[type=checkbox]").forEach(cb => cb.onchange = () => {
          st.touched = true;
          cb.checked ? st.inc.add(cb.dataset.u) : st.inc.delete(cb.dataset.u);
          renderSplit();
        });
        q("#xSplit").querySelectorAll("input[type=number]").forEach(ip => ip.oninput = () => {
          st.vals[ip.dataset.u] = ip.value;
          const r2 = compute();
          q("#xSplitFoot").innerHTML = `<span class="${r2.ok ? "pos" : "neg"}">${esc(r2.msg)}</span>`;
          q("#xSplit").querySelectorAll("[data-o]").forEach(s => {
            const o = (r2.rows.find(x => x.user_id === s.dataset.o) || {}).owed || 0;
            s.textContent = o ? SX.money(o) : "";
          });
        });
      };
      q("#xSplitSeg").querySelectorAll("button").forEach(b => b.onclick = () => {
        if (st.split_type !== b.dataset.t) { st.vals = {}; }
        st.split_type = b.dataset.t;
        if (st.split_type === "equal" && st.inc.size === 0) pool().forEach(u => st.inc.add(u));
        renderSplit();
      });
      q("#xAmt").oninput = renderSplit;
      q("#xPaid").onchange = () => st.paid_by = q("#xPaid").value;
      q("#xGroup").onchange = () => {
        st.group_id = q("#xGroup").value || null;
        st.inc = new Set(); st.vals = {}; st.touched = false;
        pool().forEach(u => st.inc.add(u));
        renderFriends(); renderPeople();
      };

      // receipt
      const renderRec = async () => {
        if (st.receiptBlob) {
          q("#xRec").innerHTML = `<img class="receipt-prev" src="${URL.createObjectURL(st.receiptBlob)}"><button type="button" class="btn sm danger" id="xRecDel" style="margin-top:6px">Remove photo</button>`;
        } else if (st.receipt_path) {
          const { data } = await db.storage.from("receipts").createSignedUrl(st.receipt_path, 600);
          q("#xRec").innerHTML = `${data ? `<img class="receipt-prev" src="${esc(data.signedUrl)}">` : `<div class="small muted">Receipt attached</div>`}<button type="button" class="btn sm danger" id="xRecDel" style="margin-top:6px">Remove photo</button>`;
        } else q("#xRec").innerHTML = "";
        const del = q("#xRecDel");
        if (del) del.onclick = () => { st.receiptBlob = null; st.receipt_path = null; q("#xFile").value = ""; renderRec(); };
      };
      q("#xFile").onchange = async () => {
        const f = q("#xFile").files[0];
        if (!f) return;
        try { st.receiptBlob = await compressImage(f); renderRec(); }
        catch (e) { SX.toast(e.message, "err"); }
      };

      q("#xSave").onclick = async () => {
        const r = compute();
        const desc = q("#xDesc").value.trim();
        if (!desc) return SX.toast("Add a description", "err");
        if (!(amt() > 0)) return SX.toast("Enter an amount", "err");
        if (!st.group_id && st.friends.size === 0) return SX.toast("Choose a group or at least one friend", "err");
        if (!r.ok) return SX.toast("Split doesn't add up: " + r.msg, "err");
        const btn = q("#xSave"); btn.disabled = true; btn.textContent = "Saving…";
        try {
          let receipt = st.receipt_path;
          if (st.receiptBlob) {
            const path = `${me}/${crypto.randomUUID ? crypto.randomUUID() : Date.now()}.jpg`;
            const { error } = await db.storage.from("receipts").upload(path, st.receiptBlob, { contentType: "image/jpeg" });
            if (error) throw error;
            receipt = path;
          }
          const id = await rpc("save_expense", { p: {
            id: st.id, group_id: st.group_id, kind: "expense", description: desc, amount: amt(),
            category: st.category, spent_on: q("#xDate").value || today(), paid_by: q("#xPaid").value,
            split_type: st.split_type, notes: q("#xNotes").value.trim(), receipt_path: receipt, shares: r.rows
          }});
          Sheet.close();
          SX.toast(editing ? "Expense updated" : "Expense added");
          await Store.load();
          if (editing) App.render();
          return id;
        } catch (e) {
          SX.toast(SX.cleanError(e), "err");
          btn.disabled = false; btn.textContent = editing ? "Save changes" : "Save";
        }
      };

      renderFriends(); renderCat(); renderPeople(); renderRec();
    });
  },

  /* ================= SETTLE UP ================= */
  settle({ group_id = null, friend_id = null } = {}) {
    const me = Store.me.id;
    let suggestions = [];
    if (group_id) {
      suggestions = Store.groupDebts(group_id).filter(d => d.from === me || d.to === me)
        .map(d => ({ ...d, group_id }));
    } else if (friend_id) {
      suggestions = Store.friendBreakdown(friend_id).map(b => (b.bal > 0
        ? { from: friend_id, to: me, amt: b.bal, group_id: b.group_id }
        : { from: me, to: friend_id, amt: -b.bal, group_id: b.group_id }));
    }
    const people = group_id ? Store.groupMembers(group_id) : [me, ...(friend_id ? [friend_id] : Store.friends())];
    const opt = sel => people.map(u => `<option value="${u}" ${u === sel ? "selected" : ""}>${esc(Store.name(u, { full: true }))}</option>`).join("");
    const first = suggestions[0];
    const ctxName = g => g ? `${esc(Store.group(g)?.emoji || "")} ${esc(Store.group(g)?.name || "group")}` : "non-group expenses";

    const body = `
      ${suggestions.length ? `<div class="label" style="margin-bottom:6px">Suggested</div>
      <div class="list" style="margin-bottom:16px">${suggestions.map((s, i) => `
        <div class="item static">${Store.avatar(s.from, "sm")}<span class="muted">→</span>${Store.avatar(s.to, "sm")}
          <div class="grow small"><b>${esc(Store.name(s.from))}</b> ${s.from === me ? "pay" : "pays"} <b>${esc(Store.name(s.to))}</b>
          <div class="muted">${friend_id ? "in " + ctxName(s.group_id) : ""}</div></div>
          <b class="${s.to === me ? "pos" : "neg"}">${SX.money(s.amt)}</b>
          <button class="btn sm primary" data-rec="${i}">Record</button></div>`).join("")}</div>
      ${suggestions.length > 1 && friend_id ? `<button class="btn primary block" id="sAll" style="margin-bottom:16px">Settle everything with ${esc(Store.name(friend_id))}</button>` : ""}
      <div class="label" style="margin-bottom:6px">Or record a custom payment</div>`
      : `<p class="muted">You're all settled up here 🎉. You can still record a payment:</p>`}
      <div class="two">
        <div class="field"><label>Who paid</label><select id="sFrom">${opt(first ? first.from : me)}</select></div>
        <div class="field"><label>To</label><select id="sTo">${opt(first ? first.to : (people.find(u => u !== me) || me))}</select></div>
      </div>
      <div class="two">
        <div class="field"><label>Amount (₹)</label><input id="sAmt" type="number" inputmode="decimal" step="0.01" class="amount-input" value="${first ? first.amt : ""}"></div>
        <div class="field"><label>Date</label><input id="sDate" type="date" value="${today()}"></div>
      </div>`;
    const foot = `<button class="btn grow" data-x>Cancel</button><button class="btn primary grow" id="sSave">Record payment</button>`;

    const record = async (from, to, amount, gid, date) => {
      await rpc("save_expense", { p: {
        group_id: gid, kind: "payment", description: "Payment", amount: SX.round2(amount),
        paid_by: from, spent_on: date || today(), split_type: "exact", category: "general",
        shares: [{ user_id: to, owed: SX.round2(amount), input: SX.round2(amount) }]
      }});
    };
    Sheet.open("Settle up", body, foot, el => {
      const q = s => el.querySelector(s);
      q("[data-x]").onclick = () => Sheet.close();
      el.querySelectorAll("[data-rec]").forEach(b => b.onclick = async () => {
        const s = suggestions[+b.dataset.rec];
        b.disabled = true;
        try { await record(s.from, s.to, s.amt, s.group_id); Sheet.close(); SX.toast("Payment recorded ✓"); Store.load(); }
        catch (e) { SX.toast(SX.cleanError(e), "err"); b.disabled = false; }
      });
      if (q("#sAll")) q("#sAll").onclick = async () => {
        q("#sAll").disabled = true;
        try {
          for (const s of suggestions) await record(s.from, s.to, s.amt, s.group_id);
          Sheet.close(); SX.toast("All settled ✓"); Store.load();
        } catch (e) { SX.toast(SX.cleanError(e), "err"); q("#sAll").disabled = false; }
      };
      q("#sSave").onclick = async () => {
        const from = q("#sFrom").value, to = q("#sTo").value, a = +q("#sAmt").value;
        if (from === to) return SX.toast("Choose two different people", "err");
        if (!(a > 0)) return SX.toast("Enter an amount", "err");
        if (from !== me && to !== me && !group_id) return SX.toast("One of them must be you", "err");
        q("#sSave").disabled = true;
        try { await record(from, to, a, group_id, q("#sDate").value); Sheet.close(); SX.toast("Payment recorded ✓"); Store.load(); }
        catch (e) { SX.toast(SX.cleanError(e), "err"); q("#sSave").disabled = false; }
      };
    });
  },

  /* ================= GROUPS ================= */
  newGroup() {
    const emojis = ["👥", "🏖️", "✈️", "🏠", "🍕", "🎉", "🚗", "🏕️", "💼", "🎓", "⚽", "❤️"];
    Sheet.open("New group", `
      <div class="field"><label>Group name</label><input id="gName" maxlength="80" placeholder="e.g. Goa Trip, Flat 302" autofocus></div>
      <div class="field"><label>Icon</label><div class="chips" id="gEmo">${emojis.map((e, i) =>
        `<span class="chip ${i === 0 ? "on" : ""}" data-e="${e}" style="font-size:20px">${e}</span>`).join("")}</div></div>
      <p class="muted small">After creating, add people by email or share the invite link.</p>`,
      `<button class="btn grow" data-x>Cancel</button><button class="btn primary grow" id="gSave">Create group</button>`, el => {
      let emo = emojis[0];
      el.querySelector("[data-x]").onclick = () => Sheet.close();
      el.querySelectorAll("[data-e]").forEach(c => c.onclick = () => {
        emo = c.dataset.e; el.querySelectorAll("[data-e]").forEach(x => x.classList.toggle("on", x === c));
      });
      el.querySelector("#gSave").onclick = async () => {
        const name = el.querySelector("#gName").value.trim();
        if (!name) return SX.toast("Enter a group name", "err");
        try {
          const g = await rpc("create_group", { p_name: name, p_emoji: emo });
          Sheet.close(); await Store.load(); location.hash = `#/group/${g.id}/settings`;
        } catch (e) { SX.toast(SX.cleanError(e), "err"); }
      };
    });
  },

  addMember(gid) {
    Sheet.open("Add people to group", `
      <div class="field"><label>Their email</label><input id="mEmail" type="email" placeholder="friend@gmail.com" autofocus></div>
      ${Store.friends().filter(f => !Store.groupMembers(gid).includes(f)).length ? `<div class="label" style="margin:12px 0 6px">Or pick a friend</div>
      <div class="chips">${Store.friends().filter(f => !Store.groupMembers(gid).includes(f)).map(f =>
        `<span class="chip" data-mail="${esc(Store.p(f).email)}">${Store.avatar(f, "sm")}${esc(Store.name(f, { full: true }))}</span>`).join("")}</div>` : ""}
      <p class="muted small" style="margin-top:12px">They need a SplitExPro account. Not signed up yet? Share the invite link from group settings.</p>`,
      `<button class="btn grow" data-x>Close</button><button class="btn primary grow" id="mAdd">Add</button>`, el => {
      el.querySelector("[data-x]").onclick = () => Sheet.close();
      const add = async mail => {
        try { const p = await rpc("add_group_member", { p_group: gid, p_email: mail }); SX.toast(`${p.name || p.email} added ✓`); el.querySelector("#mEmail").value = ""; await Store.load(); }
        catch (e) { SX.toast(SX.cleanError(e), "err"); }
      };
      el.querySelector("#mAdd").onclick = () => { const v = el.querySelector("#mEmail").value.trim(); if (v) add(v); };
      el.querySelector("#mEmail").onkeydown = e => { if (e.key === "Enter") el.querySelector("#mAdd").click(); };
      el.querySelectorAll("[data-mail]").forEach(c => c.onclick = () => { add(c.dataset.mail); c.remove(); });
    });
  },

  invite(gid) {
    const g = Store.group(gid);
    const link = `${SX.cfg.SITE_URL || SX.siteUrl()}#/join/${g.join_code}`;
    const text = `Join "${g.name}" on SplitExPro to split expenses: ${link}`;
    Sheet.open("Invite to group", `
      <p class="muted small" style="margin-top:0">Send this link. After they sign up or log in, they join automatically.</p>
      <div class="code">${esc(g.join_code)}</div>
      <input readonly value="${esc(link)}" style="margin-top:10px" onclick="this.select()">`,
      `<button class="btn grow" id="iCopy">Copy link</button>${navigator.share ? `<button class="btn primary grow" id="iShare">Share…</button>` : ""}`, el => {
      el.querySelector("#iCopy").onclick = async () => {
        try { await navigator.clipboard.writeText(text); SX.toast("Link copied"); } catch { el.querySelector("input").select(); }
      };
      const s = el.querySelector("#iShare");
      if (s) s.onclick = () => navigator.share({ title: "SplitExPro", text }).catch(() => {});
    });
  },

  /* ================= FRIENDS ================= */
  addFriend() {
    Sheet.open("Add friend", `
      <div class="field"><label>Friend's email</label><input id="fEmail" type="email" placeholder="friend@gmail.com" autofocus></div>
      <p class="muted small">Your friend needs a SplitExPro account. Not signed up yet? Send them the app link.</p>`,
      `<button class="btn grow" id="fShare">Send app link</button><button class="btn primary grow" id="fAdd">Add friend</button>`, el => {
      el.querySelector("#fAdd").onclick = async () => {
        const v = el.querySelector("#fEmail").value.trim();
        if (!v) return;
        try { const p = await rpc("add_friend_by_email", { p_email: v }); Sheet.close(); SX.toast(`${p.name || p.email} added ✓`); await Store.load(); location.hash = `#/friend/${p.id}`; }
        catch (e) { SX.toast(SX.cleanError(e), "err"); }
      };
      el.querySelector("#fEmail").onkeydown = e => { if (e.key === "Enter") el.querySelector("#fAdd").click(); };
      el.querySelector("#fShare").onclick = async () => {
        const t = `Let's split expenses on SplitExPro: ${SX.cfg.SITE_URL || SX.siteUrl()}`;
        if (navigator.share) navigator.share({ text: t }).catch(() => {});
        else { try { await navigator.clipboard.writeText(t); SX.toast("Link copied"); } catch { prompt("Copy:", t); } }
      };
    });
  },

  /* ================= SMALL PROMPTS ================= */
  editText(title, value, max, onSave) {
    Sheet.open(title, `<input id="tVal" maxlength="${max}" value="${esc(value)}" autofocus>`,
      `<button class="btn grow" data-x>Cancel</button><button class="btn primary grow" id="tSave">Save</button>`, el => {
      el.querySelector("[data-x]").onclick = () => Sheet.close();
      el.querySelector("#tSave").onclick = async () => {
        const v = el.querySelector("#tVal").value.trim();
        if (!v) return;
        try { await onSave(v); Sheet.close(); await Store.load(); } catch (e) { SX.toast(SX.cleanError(e), "err"); }
      };
    });
  },

  confirm(title, text, okLabel, fn, danger = true) {
    Sheet.open(title, `<p style="margin:0">${text}</p>`,
      `<button class="btn grow" data-x>Cancel</button><button class="btn ${danger ? "warn" : "primary"} grow" id="cOk">${okLabel}</button>`, el => {
      el.querySelector("[data-x]").onclick = () => Sheet.close();
      el.querySelector("#cOk").onclick = async () => {
        el.querySelector("#cOk").disabled = true;
        try { await fn(); Sheet.close(); } catch (e) { SX.toast(SX.cleanError(e), "err"); el.querySelector("#cOk").disabled = false; }
      };
    });
  }
};
