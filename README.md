<p align="center"><img src="assets/logo-wordmark.png" alt="SplitExPro" width="320"></p>

# 💸 SplitExPro – Splitwise-style expense sharing (free, open source)

- 🏠 **Home page** at the site address: what the app does, how to use it, FAQ, a **Quick split** calculator that works without an account, then Log in / Sign up (installed apps open straight to the app)
- 🔐 **Email login**: every person has their own account
- 🙋 **Friends**: add by email, see "owes you / you owe" per friend
- 👥 **Groups**: trips, flats, office… add people by email or an invite link
- 🧾 **Expenses**: split equally, by exact ₹, by %, or by shares. Includes date, category, notes and a receipt photo
- 💸 **Settle up**: record payments. Groups can **simplify debts**, so fewer payments are needed
- 🕘 **Activity** feed, 💬 **comments** on expenses, 📊 **charts** by category and month
- 📄 **PDF reports**: per group, per friend, and a personal "My report"; 📊 **Excel export** per group
- 🗑️ **Delete my account** (allowed once all balances are settled; old expenses show "Deleted user")
- 🗑️ **Delete with undo/restore**
- 🔄 **Live sync**: a change on one phone shows up instantly on every other phone, laptop or Android app
- 🛡️ **Privacy-safe admin dashboard** (`admin.html`): only anonymous numbers – total/active users, requests, data used per user (shown as codes like `U-1A2B3C`), database & photo storage size. Admins **cannot** see names, emails, phone numbers, groups or expenses (blocked in the database). Also counts anonymous website visitors and Quick split uses (random browser id only). Controls: sign-ups on/off, announcement banner, suspend/unsuspend a user.
- 👤 **Profile photo**, and a sign-up form with name, email, optional mobile & city (private – only the user sees them), confirm password
- 🔑 Passwords are never stored by the app: Supabase Auth keeps only one-way **bcrypt hashes**
- 📱 **Responsive**: bottom tabs on phones, sidebar + summary panel on laptops/desktops
- 💰 **₹0 hosting**: GitHub Pages + Supabase free plan

## 🧱 What it uses (all open source)

| Part | Tool | License |
|---|---|---|
| Login, database, realtime sync | [Supabase](https://github.com/supabase/supabase) (Postgres) | Apache-2.0 |
| UI | Plain HTML/CSS/JS (no framework) | – |
| Chart | Chart.js | MIT |
| Excel export | SheetJS CE | Apache-2.0 |
| Android app | [Capacitor](https://github.com/ionic-team/capacitor) | MIT |
| Website hosting | GitHub Pages (free) | – |

Supabase is open source, so you can self-host it later. The free hosted plan is used here because it costs nothing and needs no server.

---

## 📁 Files

```
index.html               ← the app
admin.html               ← admin dashboard
css/app.css              ← design (light/dark, phone/tablet/desktop)
js/config.js             ← ⚠️ put your Supabase URL + key here
js/store.js              ← data loading, live sync, balance maths
js/views.js              ← screens (dashboard, groups, friends, activity, account…)
js/forms.js              ← add/edit expense, settle up, groups, friends
js/admin.js, js/common.js
js/vendor/               ← supabase-js, Chart.js, SheetJS (bundled, no CDN needed)
supabase/schema.sql      ← run once in Supabase (tables + security rules + receipts storage)
manifest.webmanifest, sw.js, icons/   ← installable app (PWA)
package.json, capacitor.config.json, scripts/build-web.mjs  ← Android build
.github/workflows/static.yml   ← publishes the website
.github/workflows/android.yml  ← builds the APK
```

## 🚀 Setup (about 15 minutes, one time)

### 1. Create the free Supabase project

1. Go to **supabase.com** → *Start your project* → sign in with GitHub.
2. **New project** → any name (e.g. `splitexpro`) → choose a strong DB password (save it) → Region: **South Asia (Mumbai)** → *Create*.
3. Open **SQL Editor** → **New query** → paste everything from `supabase/schema.sql` → **Run**. You should see "Success".
   (Already ran an older `schema.sql`? Then run only the update files you haven't run yet, in order: `update-1-delete-account.sql`, `update-2-privacy-admin.sql`, `update-3-home-visitors.sql`.)
4. Open **Project Settings → API Keys**. Copy the **Project URL** and the **Publishable key** (or the legacy `anon` key).
   ⚠️ Never use the `secret` / `service_role` key in the app.
5. Paste them into `js/config.js`:

```js
SUPABASE_URL: "https://abcdxyz.supabase.co",
SUPABASE_KEY: "sb_publishable_xxxxxxxx",
SITE_URL: "https://gagan-gk.github.io/SplitExPro/"
```

It is safe for the publishable key to be public. The security rules in `schema.sql` decide who can see what:
- You only see groups you are in, and non-group expenses you are part of.
- You can only split with your friends or group members; splits must add up to the total.
- Money is changed only through checked database functions (no direct table writes).
- Nobody can make themselves admin from the app.
- Logged-out visitors get nothing.
- Receipt photos are in a private storage bucket, visible only to people who can see that expense.

### 2. Login emails (important)

Supabase's built-in email sender only delivers to members of your Supabase team, so normal users would never receive the "confirm your email" mail. Pick one:

**Option A – easiest:** *Authentication → Sign In / Providers → Email* → turn **off "Confirm email"**. People can sign up and use the app immediately.
(The "Forgot password" email still won't reach users until you do Option B.)

**Option B – proper:** *Authentication → Emails → SMTP Settings* → enable **Custom SMTP** with a free provider (for example Brevo, or Gmail with an App Password). Confirmation and password-reset emails then work for everyone.

Then open *Authentication → URL Configuration*:
- **Site URL**: `https://gagan-gk.github.io/SplitExPro/`
- **Redirect URLs**: add the same URL.

### 3. Publish the website (GitHub Pages)

1. Replace the repo's files with this folder's files and push to `main`.
2. In the repo, go to **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Wait about 1 minute (watch the **Actions** tab). The app is live at `https://gagan-gk.github.io/SplitExPro/`.

### 4. Make yourself admin

1. Open the app and **Sign up** with your email.
2. In Supabase **SQL Editor**, run:
   ```sql
   update public.profiles set is_admin = true where email = 'your@email.com';
   ```
3. Reload the app. **Account → Admin dashboard** appears, and you can also open `…/SplitExPro/admin.html` directly. The admin is a normal user for money data: they only see their own groups and expenses, plus anonymous statistics.

---

## 📱 Android

### Option 1 – Install from Chrome (no APK, always the newest version)
Open the website in Chrome on Android → ⋮ menu → **Add to Home screen / Install app**. It opens full-screen like an app.

### Option 2 – Real APK (built for free by GitHub)
Every push to `main` runs **Build Android APK**.
1. In the repo, open **Releases** → **Android app (latest)** → download **SplitExPro.apk** on your phone.
2. Open it. Android asks you to allow "install unknown apps" for your browser or Files app once → **Install**.

By default the APK is signed with a throw-away debug key that changes on every build, so to update you may need to uninstall first. Your data is safe because it lives in the cloud: just log in again.
To get smooth updates, create your own signing key once:

```bash
keytool -genkeypair -v -keystore splitex.jks -alias splitex -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 splitex.jks > splitex.b64      # on Mac: base64 -i splitex.jks -o splitex.b64
```

Then add 3 secrets under **repo → Settings → Secrets and variables → Actions**:
`ANDROID_KEYSTORE_BASE64` (contents of splitex.b64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (`splitex`).
Keep `splitex.jks` and the password safe. If you lose them, you can't publish updates over the old install.

Website, PWA and APK all use the same login and the same database, so a change made in any of them shows up in all of them.

---

## 🧭 How to use

1. **Sign up** with your name, email and password.
2. **Groups → New group** (e.g. "Goa Trip"). Add people by email. They need an account first. Or use **Invite** to send a link: when they open it and log in, they join automatically.
3. **Add expense**: pick the group (or "No group" + friends), the amount, who paid, and how to split it. You can also set a category, date, notes and a receipt photo.
4. Balances update everywhere instantly. The green dot **Synced** shows live sync is on.
5. **Settle up** records a payment. In a group, it suggests who should pay whom. With "Simplify group debts" on (group ⚙️ settings), this is the smallest number of payments.
6. Open any expense to see the split, add **comments**, edit or delete it. Deleted expenses can be restored from Activity.
7. **Totals / Charts** show spending by category and by month. **Export** downloads an Excel file.

## ⚠️ Free-plan notes

- Supabase **pauses a free project after about 1 week with no database activity**. Using the app regularly keeps it awake. If it does pause, open the Supabase dashboard and press **Restore**; your data is kept.
- The free plan allows 2 active projects, 500 MB database, 1 GB file storage (receipts are shrunk before upload) and 50,000 monthly users.
- There are no automatic backups on the free plan. Use **Admin → Export all** now and then.

---

## 📜 License
Free to use, modify, and share.
