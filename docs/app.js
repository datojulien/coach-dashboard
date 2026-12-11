import {
  calendarBounds, categories, counts, currentWeek, distance, duration, exerciseHistory, formatDay, heartRateZones, inMonth, inWeek,
  labels, latestProgrammes, localDay, monthsBetween, monthTitle, name, plus, splitOf,
  weekOf, weeksBetween, weeksOfMonth, weekTitle, whatsappSummary, zone,
} from "./model.mjs";

const endpoint = "https://lqbvvpfvpxwmjzjdefhf.supabase.co/functions/v1/coach-portal";
const pushEndpoint = new URL("training-room-push", endpoint).href;
const $ = (id) => document.getElementById(id);
const storageKey = "training-room-session-v2";
const verifierKey = "training-room-pkce-v1";
const installSeenKey = "training-room-install-help-v1";
const android = /Android/i.test(navigator.userAgent);
const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const standalone = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;
let androidInstallPrompt;
// Project Pages sites share an origin. Persistent sessions are for the dedicated origin.
const sharedPagesOrigin = location.hostname.endsWith(".github.io");
const storageFor = (key) => key === storageKey && sharedPagesOrigin ? sessionStorage : localStorage;
const redirect = new URL("./", location.href).href;
const accountAddress = new URL("#account", redirect).href;
let publicMode = false;
let session = null;
let viewToken = null;
let data = null;
let tab = "tracker";
let filter = "all";
let month = "";
let activeDay = "";
let exercise = "";
let activeLoad;
let generation = 0;
let lastCheck = 0;
let ownerSetup = null;
let pushSetup;

const safe = (input) => String(input ?? "").replace(/[&<>"']/g, (character) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const icon = (id) => `<svg aria-hidden="true"><use href="icons.svg#${id}"/></svg>`;
const stamp = (date) => date
  ? new Intl.DateTimeFormat("en-GB", { timeZone: zone, dateStyle: "medium", timeStyle: "short" }).format(new Date(date))
  : null;

function stored(key) {
  try { return JSON.parse(storageFor(key).getItem(key)); } catch { return null; }
}
function store(key, value) {
  try {
    if (value == null) storageFor(key).removeItem(key);
    else storageFor(key).setItem(key, JSON.stringify(value));
  } catch { /* The active tab can still authenticate if storage is unavailable. */ }
}
const installGuideKey = () => viewToken ? `${installSeenKey}-coach` : installSeenKey;

function updateNativeInstallButton() {
  $("install-native").hidden = !androidInstallPrompt || Boolean(viewToken);
}

function openInstallGuide() {
  const coachLink = Boolean(viewToken);
  $("install-ios-app").hidden = coachLink;
  $("install-ios-link").hidden = !coachLink;
  $("install-android-app").hidden = coachLink;
  $("install-android-link").hidden = !coachLink;
  $("install-ios-fallback").hidden = !ios || !coachLink;
  $("install-signin").hidden = coachLink || publicMode;
  updateNativeInstallButton();
  $("install-guide").showModal();
  store(installGuideKey(), true);
}

function offerInstallGuide() {
  if ((!ios && !android) || standalone()) return;
  $("install-ios").hidden = !ios;
  $("install-android").hidden = !android;
  $("install-help").hidden = false;
  if (!stored(installGuideKey())) openInstallGuide();
}

$("install-help").onclick = (event) => {
  event.currentTarget.focus({ preventScroll: true });
  openInstallGuide();
};
if (android && !standalone()) {
  addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    androidInstallPrompt = event;
    updateNativeInstallButton();
  });
  $("install-native").onclick = async () => {
    if (!androidInstallPrompt || viewToken) return;
    const prompt = androidInstallPrompt;
    androidInstallPrompt = null;
    $("install-native").disabled = true;
    try {
      await prompt.prompt();
      if ((await prompt.userChoice).outcome === "accepted") $("install-guide").close();
    } catch {
      // The browser-menu instructions are still available.
    } finally {
      $("install-native").disabled = false;
      updateNativeInstallButton();
    }
  };
  addEventListener("appinstalled", () => {
    androidInstallPrompt = null;
    updateNativeInstallButton();
    if (viewToken) return;
    $("install-help").hidden = true;
    $("install-guide").close();
  });
}

function saveSession(next) {
  session = next;
  store(storageKey, next);
}
function clear(message = "", keepAccount = false) {
  generation++;
  if (!keepAccount) {
    saveSession(null);
    store(verifierKey, null);
  }
  viewToken = null;
  data = null;
  activeLoad = null;
  lastCheck = 0;
  tab = "tracker";
  filter = "all";
  month = "";
  activeDay = "";
  exercise = "";
  $("content").replaceChildren();
  $("detail-body").replaceChildren();
  $("detail-title").textContent = $("detail-date").textContent = "";
  $("summary-text").value = $("callback-copy").value = $("callback").value = $("email").value = "";
  $("owner-email").value = "";
  $("owner-login-form").reset();
  closeOwnerSetup();
  $("callback-transfer").hidden = true;
  $("link-help").open = false;
  $("notice").textContent = $("sync-state").textContent = $("refresh-state").textContent = "";
  $("private-link-url").value = "";
  for (const id of ["detail", "summary-dialog", "private-link-dialog", "install-guide"]) if ($(id).open) $(id).close();
  $("app").hidden = $("resume").hidden = $("signout").hidden = true;
  $("notifications").hidden = $("install-help").hidden = true;
  $("signout").textContent = "Sign out";
  $("login").hidden = publicMode;
  $("login-message").textContent = message;
}

function closePrivateView(message = "") {
  history.replaceState(null, "", redirect);
  publicMode = true;
  clear("", true);
  return load().then(() => { $("notice").textContent = message; });
}

function accessLost(message) {
  if (viewToken) closePrivateView(message);
  else clear(message);
}

async function request(action, body = {}, token = session?.access_token) {
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify({ action, ...body }), cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json.error || "Could not reach Training Room. Try again.");
    error.status = response.status;
    throw error;
  }
  return json;
}

async function api(action, body) {
  const previous = session;
  const active = generation;
  try {
    return await request(action, body);
  } catch (error) {
    if (error.status !== 401 || !previous?.refresh_token || active !== generation) throw error;
    const refresh = async () => {
      if (active !== generation) throw error;
      const newer = stored(storageKey) ?? session;
      if (newer?.access_token !== previous.access_token) session = newer;
      if (session?.access_token === previous.access_token) {
        const next = await request("refresh", { refresh_token: previous.refresh_token }, null);
        if (active !== generation) throw error;
        saveSession(next);
      }
      return request(action, body);
    };
    return navigator.locks ? navigator.locks.request(storageKey, refresh) : refresh();
  }
}

async function pushRequest(action, subscription) {
  const response = await fetch(pushEndpoint, {
    ...(action ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, subscription }),
    } : {}),
    cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
  });
  if (!response.ok) throw new Error("Workout alerts couldn’t be updated. Try again.");
  return response.json();
}

function showNotificationState(subscription) {
  $("notification-toggle").textContent = subscription ? "Turn off workout alerts" : "Enable workout alerts";
}

async function setupNotifications(registration) {
  if (ios && !standalone()) {
    $("notifications").hidden = !publicMode;
    $("notification-toggle").onclick = openInstallGuide;
    $("notification-status").textContent = "On iPhone, install Training Room first.";
    return;
  }
  if (!registration || !("PushManager" in window) || !("Notification" in window)) return;
  const { publicKey } = await pushRequest();
  let subscription = await registration.pushManager.getSubscription();
  showNotificationState(subscription);
  $("notifications").hidden = !publicMode;
  $("notification-toggle").onclick = async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    const status = $("notification-status");
    status.textContent = "";
    try {
      if (subscription) {
        await pushRequest("unsubscribe", subscription);
        await subscription.unsubscribe();
        subscription = null;
        status.textContent = "Workout alerts are off.";
      } else {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          status.textContent = "Allow notifications in your device or browser settings.";
          return;
        }
        const encoded = publicKey.replace(/-/g, "+").replace(/_/g, "/");
        const key = Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0));
        const created = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        try {
          await pushRequest("subscribe", created);
          subscription = created;
        } catch (error) {
          await created.unsubscribe();
          throw error;
        }
        status.textContent = "Workout alerts are on.";
      }
      showNotificationState(subscription);
    } catch {
      status.textContent = "Workout alerts couldn’t be updated. Try again.";
    } finally { button.disabled = false; }
  };
}

function freshSync() {
  if (publicMode) {
    $("sync-state").textContent = "Public training log";
    $("refresh-state").textContent = "";
    return;
  }
  const { hevy, opengym, apple, apple_latest_record: received } = data.sync || {};
  const olderThan = (timestamp, hours) => timestamp && Date.now() - Date.parse(timestamp) > hours * 3600000;
  const strengthSync = opengym || hevy;
  const strengthSource = opengym ? "openGym" : "Hevy";
  const strengthText = strengthSync ? strengthSource + " " + stamp(strengthSync) + (olderThan(strengthSync, 1) ? " (stale)" : "") : strengthSource + " sync time unavailable";
  const appleText = apple ? "Apple Watch " + stamp(apple) + (olderThan(apple, 36) ? " (stale)" : "")
    : received ? "Apple Watch record received " + stamp(received) + (olderThan(received, 36) ? " (over 36 hours ago)" : "")
    : "Apple Watch receipt time unavailable";
  $("sync-state").textContent = strengthText + " · " + appleText;
  $("refresh-state").textContent = "Page refreshed " + stamp(data.fetched_at) + " MYT";
}
async function load() {
  if (!publicMode && !session && !viewToken) return false;
  if (activeLoad) return activeLoad;
  const active = generation;
  const shared = viewToken;
  $("refresh").disabled = true;
  if (!data) {
    $("login").hidden = $("resume-retry").hidden = true;
    $("resume").hidden = false;
    $("signout").hidden = publicMode || Boolean(shared);
    $("resume-status").textContent = "Opening your training log…";
  }
  lastCheck = Date.now();
  const operation = (async () => {
    try {
      const result = publicMode ? await request("public_dashboard", {}, null)
        : shared ? await request("view_dashboard", {}, shared) : await api("dashboard");
      if (active !== generation) return false;
      data = result;
      if (!month) month = localDay(new Date()).slice(0, 7);
      if (data.role !== "owner" && tab === "manage") tab = "tracker";
      document.querySelector('[data-tab="manage"]').hidden = data.role !== "owner";
      const showReview = !publicMode || data.coach_feedback;
      document.querySelector('[data-tab="review"]').hidden = !showReview;
      if (!showReview && tab === "review") tab = "tracker";
      $("view-mode").hidden = !shared;
      $("view-mode").textContent = data.role === "reviewer" ? "Coach review access · Read-only" : "Read-only access";
      $("login").hidden = $("resume").hidden = true;
      $("app").hidden = false;
      $("signout").hidden = publicMode || Boolean(shared);
      $("notice").textContent = "";
      freshSync();
      render();
      if (publicMode) pushSetup?.then(() => { if (publicMode && $("notification-toggle").onclick) $("notifications").hidden = false; });
      return true;
    } catch (error) {
      if (active !== generation) return false;
      if (!publicMode && (error.status === 401 || error.status === 403)) accessLost(error.message);
      else if (data) $("notice").textContent = "Refresh failed. Showing the last data loaded in this tab.";
      else {
        $("resume-status").textContent = "Couldn’t open your training log. Check your connection and try again.";
        $("resume-retry").hidden = false;
      }
      return false;
    } finally {
      if (active === generation) {
        $("refresh").disabled = false;
        activeLoad = null;
      }
    }
  })();
  activeLoad = operation;
  return operation;
}

function workoutRow(workout) {
  const { id, title, category, review, date, duration_s } = workout;
  const summary = [formatDay(localDay(date)), labels[category], duration(duration_s)];
  if (category === "cardio") {
    if (workout.distance_m > 0) summary.push(distance(workout.distance_m));
    if (workout.apple_health?.average_hr_bpm > 0) summary.push(`${Math.round(workout.apple_health.average_hr_bpm)} bpm avg`);
  }
  const status = category === "coach" && (!publicMode || data.coach_feedback)
    ? `<span class="tag ${review?.reviewed ? "" : "pending"}">${review?.reviewed ? "Reviewed" : "To review"}</span>` : "";
  return `<button class="workout" data-id="${safe(id)}">
    <span class="bubble ${category}">${icon(category)}</span>
    <span class="wtext"><strong>${safe(name(title))}</strong>
      <small>${safe(summary.filter(Boolean).join(" · "))}</small></span>
    ${status}<span class="chev">${icon("arrow")}</span></button>`;
}

function weekStrip(week, today, sessions) {
  const dayCounts = new Map();
  for (const session of sessions) {
    const day = localDay(session.date);
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1);
  }
  return `<ul class="week-strip" aria-label="Workout days this week">${Array.from({ length: 7 }, (_, offset) => {
    const day = plus(week, offset);
    const count = dayCounts.get(day);
    const dateLabel = formatDay(day, { weekday: "long", month: "short", day: "numeric" });
    const tile = `<span aria-hidden="true">${formatDay(day, { weekday: "short" })}</span><strong aria-hidden="true">${Number(day.slice(-2))}</strong>`;
    const current = day === today ? ' aria-current="date"' : "";
    return count
      ? `<li><button class="week-day recorded" data-day="${day}" aria-pressed="${day === activeDay}"${current}
          aria-label="${dateLabel}, ${count} ${count === 1 ? "workout" : "workouts"}">${tile}</button></li>`
      : `<li><span class="week-day"${current}>${tile}<span class="visually-hidden">${dateLabel}, no workouts</span></span></li>`;
  }).join("")}</ul>`;
}

function tracker() {
  const now = currentWeek();
  const today = localDay(new Date());
  const { start, end } = calendarBounds(data, today);
  const weekly = data.sessions.filter((s) => inWeek(s, now));
  const byCategory = counts(weekly);
  const coveredMonths = monthsBetween(start, end).reverse();
  if (!coveredMonths.includes(month)) {
    month = today.slice(0, 7);
    activeDay = "";
  }
  const history = data.sessions.filter((s) =>
    (activeDay ? localDay(s.date) === activeDay : inMonth(s, month)) && (filter === "all" || s.category === filter));
  const weeks = activeDay ? [weekOf(activeDay)] : weeksOfMonth(month, end, start).reverse();
  return `<section class="week-summary">
    <div class="week-band"><h2>This week</h2>
      <p>${weekTitle(now)} · ${weekly.length} ${weekly.length === 1 ? "workout" : "workouts"}</p>
      ${weekStrip(now, today, weekly)}</div>
    <dl class="week-counts">${["coach", "cardio", "independent"].map((k) =>
      `<div class="${k}"><dt>${labels[k]}</dt><dd>${byCategory[k]}</dd></div>`).join("")}</dl>
  </section>
  <section aria-labelledby="history">
    <div class="history-head"><h2 id="history">Workout history</h2><span class="muted">${history.length} ${history.length === 1 ? "workout" : "workouts"}</span></div>
    <div class="toolbar"><select id="month" aria-label="Choose month">${coveredMonths.map((m) =>
      `<option value="${m}" ${m === month ? "selected" : ""}>${monthTitle(m)}</option>`).join("")}</select>
      <button id="copy" class="action">Copy summary</button></div>
    <div class="filters" aria-label="Workout category">${["all", ...categories].map((k) =>
      `<button data-filter="${k}" aria-pressed="${k === filter}">${labels[k] || "All"}</button>`).join("")}</div>
    ${activeDay ? '<button id="clear-day" class="quiet clear-day">Show full month</button>' : ""}
    ${weeks.map((week) => {
      const list = history.filter((s) => inWeek(s, week));
      const title = activeDay ? formatDay(activeDay, { weekday: "long", day: "numeric", month: "short" }) : weekTitle(week);
      return `<section class="panel week"><div class="week-head"><h3>${title}</h3>
        <span class="muted">${list.length} ${list.length === 1 ? "workout" : "workouts"}</span></div>
        ${list.length ? list.map(workoutRow).join("") : '<p class="empty">No workouts recorded.</p>'}</section>`;
    }).join("")}
  </section>`;
}

function setBars(periods) {
  const max = Math.max(1, ...periods.map(({ sessions }) => sessions.length));
  return `<div class="bars">${periods.map(({ title, short, sessions }) => {
    const c = counts(sessions);
    const label = `${title}, ${c.coach} coach, ${c.independent} independent, ${c.cardio} cardio`;
    let bottom = 100;
    const segments = categories.map((k) => {
      const height = 100 * c[k] / max;
      bottom -= height;
      return height ? `<rect class="${k}" x="0" y="${bottom}" width="20" height="${height}"/>` : "";
    }).join("");
    return `<div class="bar-col" aria-label="${safe(label)}" role="img"><span class="bar-total">${sessions.length}</span>
      <svg class="chart" aria-hidden="true" viewBox="0 0 20 100" preserveAspectRatio="none">${segments}</svg>
      <small>${short}</small></div>`;
  }).join("")}</div>
  <ul class="legend">${categories.map((k) => `<li class="${k}">${labels[k]}</li>`).join("")}</ul>`;
}
function programmePanel() {
  return `<section class="panel"><h3>Training programmes</h3><ul class="programmes">
  ${latestProgrammes(data.routines || [], data.sessions).map(({ split, routine, workout }) =>
    `<li><strong>${split[0].toUpperCase() + split.slice(1)}</strong><div>${routine ? safe(name(routine.title)) : "No assignment recorded"}</div>
    ${routine ? `<small>${workout ? "Completed " + formatDay(localDay(workout.date)) + " · " + (workout.review?.reviewed ? "Reviewed" : "Awaiting review") : "Assigned · Awaiting completion"}</small>` : ""}
    ${workout ? "<small>Next assignment unconfirmed</small>" : ""}</li>`).join("")}</ul></section>`;
}
function progress() {
  const sessions = data.sessions;
  const today = localDay(new Date());
  const { start, end } = calendarBounds(data, today);
  const weeks = weeksBetween(start, end);
  const recentWeeks = weeks.slice(-8);
  const weekly = recentWeeks.map((w, index) => ({
    title: weekTitle(w),
    short: formatDay(w, index === 0 || recentWeeks[index - 1].slice(0, 7) !== w.slice(0, 7) ? undefined : { day: "numeric" }),
    sessions: sessions.filter((s) => inWeek(s, w)),
  }));
  const monthly = monthsBetween(start, end).slice(-6).map((m) => ({
    title: monthTitle(m), short: formatDay(m + "-01", { month: "short" }), sessions: sessions.filter((s) => inMonth(s, m)),
  }));
  const exercises = exerciseHistory(sessions);
  if (!exercises.has(exercise)) exercise = [...exercises.keys()][0];
  const history = exercises.get(exercise)?.entries || [];
  const estimates = history.flatMap((entry) => entry.estimate == null ? [] : [entry.estimate]);
  const last = history.at(-1);
  const byCategory = counts(sessions);
  const splits = { push: 0, pull: 0, legs: 0, other: 0 };
  for (const s of sessions) if (s.category === "coach") splits[splitOf(s.title) || "other"]++;
  const cardio = sessions.filter((s) => s.category === "cardio");
  const measured = cardio.filter((s) => s.duration_s != null);
  const cardioDistances = cardio.filter((s) => s.distance_m > 0);
  const cardioEnergy = cardio.filter((s) => s.apple_health?.active_energy_kcal > 0);
  const active = weeks.filter((w) => sessions.some((s) => inWeek(s, w))).length;
  const reportDate = { day: "numeric", month: "short", year: "numeric" };
  const period = end > today ? `${formatDay(start, reportDate)} – ${formatDay(end, reportDate)}` : `Since ${formatDay(start, reportDate)}`;
  return `<div class="section-head"><h2>Progress</h2><p>${period} · Malaysia time</p></div>
    <section class="panel"><h3>Training frequency</h3><p class="muted">Trained in ${active} of ${weeks.length} weeks.</p>
      <h4>Last ${weekly.length} weeks</h4>${setBars(weekly)}
      <h4>Last ${monthly.length} months</h4>${setBars(monthly)}</section>
    <section class="panel"><h3>Training mix</h3><dl class="metrics">
      ${categories.map((k) => `<div><dt>${labels[k]}</dt><dd>${byCategory[k]}</dd></div>`).join("")}</dl>
      <h4>Coach sessions by split</h4><dl class="metrics splits">${Object.entries(splits).map(([k, v]) =>
        `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl></section>
    ${programmePanel()}
    <section class="panel"><h3>Exercise progression</h3>${last ? `
      <label for="exercise">Exercise</label><select id="exercise">${[...exercises].sort((a, b) => a[1].name.localeCompare(b[1].name))
        .map(([k, v]) => `<option value="${safe(k)}" ${k === exercise ? "selected" : ""}>${safe(v.name)}</option>`).join("")}</select>
      <dl class="metrics"><div><dt>Latest top set</dt><dd>${last.kg} kg × ${last.reps}</dd></div>
      <div><dt>Best estimated 1RM</dt><dd>${estimates.length ? Math.round(Math.max(...estimates)) + " kg" : "Unavailable"}</dd></div></dl>
      <table><thead><tr><th scope="col">Date</th><th scope="col">Top set</th><th scope="col">Est. 1RM</th></tr></thead><tbody>
      ${history.slice(-8).reverse().map((e) => `<tr><td>${formatDay(localDay(e.date))}</td><td>${e.kg} kg × ${e.reps}</td><td>
        ${e.estimate == null ? "—" : Math.round(e.estimate) + " kg"}</td></tr>`).join("")}</tbody></table>
      <p class="notice">The top set is the heaviest logged set. Estimated 1RM uses the Epley formula on sets of up to 10 reps, excluding warm-ups.</p>` :
        '<p class="empty">No weighted working sets are available.</p>'}</section>
    <section class="panel"><h3>Cardio</h3><dl class="metrics"><div><dt>Sessions</dt><dd>${cardio.length}</dd></div>
      <div><dt>Logged duration</dt><dd>${measured.length ? safe(duration(measured.reduce((sum, s) => sum + s.duration_s, 0))) : "Unavailable"}</dd></div>
      ${cardioDistances.length ? `<div><dt>Recorded distance</dt><dd>${safe(distance(cardioDistances.reduce((sum, s) => sum + s.distance_m, 0)))}</dd></div>` : ""}
      ${cardioEnergy.length ? `<div><dt>Recorded active energy</dt><dd>${Math.round(cardioEnergy.reduce((sum, s) => sum + s.apple_health.active_energy_kcal, 0)).toLocaleString("en-GB")} kcal</dd></div>` : ""}
      </dl><p class="notice">Duration recorded for ${measured.length} of ${cardio.length} sessions.</p></section>`;
}

function reviewPanel() {
  const workouts = data.sessions.filter((s) => s.category === "coach");
  const section = (heading, list, empty) => `<section class="panel"><h3>${heading} <span class="muted">· ${list.length}</span></h3>
    ${list.length ? list.map(workoutRow).join("") : `<p class="empty">${empty}</p>`}</section>`;
  return `<div class="section-head"><h2>Coach review</h2></div>
    ${section("Awaiting review", workouts.filter((s) => !s.review?.reviewed), "No workouts awaiting review.")}
    ${section("Reviewed", workouts.filter((s) => s.review?.reviewed), "No reviewed workouts yet.")}`;
}

function manage() {
  const row = (routine, approved) => `<div class="manage-row"><div><strong>${safe(name(routine.title))}</strong>
    ${routine.date ? `<small>Completed ${formatDay(localDay(routine.date))}</small>` : ""}</div>
    <button class="action" data-routine="${safe(routine.routine_id)}" data-enable="${!approved}">${approved ? "Remove" : "Approve"}</button></div>`;
  return `<div class="section-head"><h2>Manage</h2></div>
    <section class="panel"><h3>Coach access</h3><form id="member-form"><label for="coach-email">Coach’s email</label>
      <input id="coach-email" type="email" required autocomplete="off" maxlength="254" placeholder="coach@example.com">
      <button class="primary">Grant access</button></form>
      <p class="notice">Approved coaches can use Coach email sign-in on the account page.</p>
      ${data.members.map((m) => `<div class="manage-row"><strong>${safe(m.email)}</strong>
        <button class="action ${m.enabled ? "danger" : ""}" data-member="${safe(m.email)}" data-enable="${!m.enabled}">
          ${m.enabled ? "Revoke" : "Restore"}</button></div>`).join("")}</section>
    <section class="panel"><h3>Private view links</h3>
      <p class="notice">These links provide read-only access to workouts and optional coach feedback.</p>
      <form id="private-link-form"><label for="private-link-label">Link label</label>
        <input id="private-link-label" name="label" type="text" required maxlength="48" placeholder="My coach">
        <label for="private-link-access">Link access</label><select id="private-link-access">
          <option value="view">View workouts and progress</option><option value="review">View workouts and coach feedback</option>
        </select>
        <button class="primary">Create private link</button></form>
      ${(data.view_links || []).map((link) => `<div class="manage-row"><div><strong>${safe(link.label)}</strong>
        <small>${link.can_review ? "Review access" : "Read-only"} · Created ${stamp(link.created_at)} MYT</small></div>
        <button class="action danger" data-view-link-id="${safe(link.id)}" aria-label="Revoke link for ${safe(link.label)}">Revoke</button></div>`).join("")}</section>
    <section class="panel"><h3>Routines to confirm</h3><p class="notice">Approve a routine only after your coach has assigned it.</p>
      ${data.candidates.length ? data.candidates.map((r) => row(r, false)).join("") : '<p class="empty">No candidate routines.</p>'}
      <details><summary>Approved routines (${data.routines?.length ?? 0})</summary>${(data.routines || []).map((r) => row(r, true)).join("")}</details>
      <p class="notice">To correct a single workout, open its details from Tracker.</p></section>
    <section class="panel"><h3>Data synchronisation</h3><p class="notice">${safe($("sync-state").textContent)}</p>
      <p class="notice">${data.sync?.opengym ? "openGym routine catalogue " + stamp(data.sync.opengym) + " MYT"
        + (Date.now() - Date.parse(data.sync.opengym) > 3600000 ? " (stale)" : "")
        : data.sync?.hevy_routines ? "Hevy routine catalogue " + stamp(data.sync.hevy_routines) + " MYT"
        + (Date.now() - Date.parse(data.sync.hevy_routines) > 3600000 ? " (stale)" : "") : "Routine catalogue sync time unavailable"}</p>
      <p class="muted">${safe($("refresh-state").textContent)}</p></section>`;
}

function render() {
  if (!data) return;
  const view = { tracker, progress, review: reviewPanel, manage }[tab];
  $("content").innerHTML = view();
  for (const button of document.querySelectorAll("[data-tab]")) {
    if (button.dataset.tab === tab) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
}

function appleHealthPanel(workout) {
  const apple = workout.apple_health;
  if (!apple) return "";
  const metrics = [
    ["Average heart rate", apple.average_hr_bpm, "bpm"],
    ["Peak heart rate", apple.maximum_hr_bpm, "bpm"],
    ["Active energy", apple.active_energy_kcal, "kcal"],
  ].filter(([, value]) => Number.isFinite(value) && value > 0);
  return `<section class="detail-section apple-health" aria-labelledby="apple-health-title">
    <h3 id="apple-health-title">Apple Health</h3>
    ${apple.is_indoor == null ? "" : `<p class="muted">${apple.is_indoor ? "Indoor workout" : "Outdoor workout"}</p>`}
    ${metrics.length ? `<dl class="metrics">${metrics.map(([label, value, unit]) =>
      `<div><dt>${label}</dt><dd>${Math.round(value)} ${unit}</dd></div>`).join("")}</dl>` : ""}
    <div id="apple-effort" aria-live="polite"><p class="muted">Loading heart-rate trend…</p></div>
  </section>`;
}

function heartRateChart(points, zones) {
  const hasReading = (bpm) => Number.isFinite(bpm) && bpm > 0;
  const timeline = points.filter(([minute]) => Number.isFinite(minute));
  const readings = timeline.filter(([, bpm]) => hasReading(bpm));
  if (!readings.length) return "";
  const lower = Math.max(0, Math.floor(Math.min(...readings.map(([, bpm]) => bpm)) / 10) * 10);
  const upper = Math.max(lower + 10, Math.ceil(Math.max(...readings.map(([, bpm]) => bpm)) / 10) * 10);
  const end = Math.max(1, ...timeline.map(([minute]) => minute));
  const plot = { left: 36, right: 310, top: 19, bottom: 109 };
  const y = (bpm) => plot.bottom - (bpm - lower) / (upper - lower) * (plot.bottom - plot.top);
  const bands = zones.map((zone, index) => {
    const bottom = Math.max(lower, zone.lower);
    const top = Math.min(upper, zone.upper);
    return top > bottom ? `<rect class="heart-zone-band" data-zone="${index + 1}" x="${plot.left}" y="${y(top)}"
      width="${plot.right - plot.left}" height="${y(bottom) - y(top)}"/>` : "";
  }).join("");
  const ticks = [lower, upper];
  for (const { upper: bpm } of zones) {
    if (bpm > lower && bpm < upper && ticks.every((tick) => Math.abs(y(tick) - y(bpm)) >= 13)) ticks.push(bpm);
  }
  const maxMissingMinutes = 5;
  const path = [];
  const bridges = [];
  let previous = "";
  let missingSince = null;
  for (const [minute, bpm] of timeline) {
    if (!hasReading(bpm)) {
      missingSince ??= minute;
      continue;
    }
    const x = (plot.left + minute / end * (plot.right - plot.left)).toFixed(1);
    const position = `${x},${y(bpm).toFixed(1)}`;
    if (previous && missingSince === null) {
      path.push(`L${position}`);
    } else {
      path.push(`M${position}h.01`);
      // The API emits a bucket for each interval, including empty ones.
      // Measure the missing buckets, excluding the two recorded endpoints.
      if (previous && Math.round((minute - missingSince) * 100) <= maxMissingMinutes * 100) {
        bridges.push(`M${previous}L${position}`);
      }
    }
    previous = position;
    missingSince = null;
  }
  const descriptions = [bands && "heart-bands-note", bridges.length && "heart-gap-note"].filter(Boolean).join(" ");
  return `<h4>Heart rate during the workout</h4><svg class="heart-trend" viewBox="0 0 320 136" role="img" aria-label="Heart-rate trend over the workout, in beats per minute"${descriptions ? ` aria-describedby="${descriptions}"` : ""}>
    ${bands ? '<desc id="heart-bands-note">Shaded bands match the heart-rate zones listed below.</desc>' : ""}
    ${bands}
    <text x="6" y="9" class="heart-chart-unit">bpm</text>
    ${ticks.map((bpm) => `<path class="heart-grid" d="M${plot.left},${y(bpm)}H${plot.right}"/>
      <text x="29" y="${y(bpm) + 4}" text-anchor="end">${bpm}</text>`).join("")}
    <text x="${plot.left}" y="128">0 min</text>
    <text x="${plot.right}" y="128" text-anchor="end">${Math.round(end)} min</text>
    ${bridges.length ? `<path class="heart-line heart-gap" d="${bridges.join(" ")}"/>` : ""}
    <path class="heart-line" d="${path.join(" ")}"/>
  </svg>${bridges.length ? '<p id="heart-gap-note" class="heart-gap-note">Dashed lines connect readings across short gaps.</p>' : ""}`;
}

async function loadAppleEffort(id, target) {
  const active = generation;
  try {
    const effort = publicMode ? await request("public_apple_effort", { id }, null)
      : viewToken ? await request("view_apple_effort", { id }, viewToken) : await api("apple_effort", { id });
    if (active !== generation || !target.isConnected) return;
    const zones = heartRateZones(effort.zone_lower_limits);
    const chart = heartRateChart(effort.graph_points || [], zones);
    const times = Array.isArray(effort.zone_seconds) && effort.zone_seconds.length === 5 ? effort.zone_seconds : null;
    const coverage = effort.coverage_pct;
    const source = effort.zones_recalculated ? "Used the earliest saved Watch zone settings." :
      (effort.zone_snapshot_stale ? "Used the most recent saved Watch zone settings." : "");
    const legend = times || zones.length ? `<h4>${times ? "Estimated time in heart-rate zones" : "Heart-rate zones"}</h4>
      <dl class="metrics heart-zones">${(zones.length ? zones : times).map((_, i) => `<div class="heart-zone" data-zone="${i + 1}">
        <dt><span class="heart-zone-key">Zone ${i + 1}</span></dt>
        <dd>${zones[i] ? `<span class="heart-zone-range">${safe(zones[i].range)}<span class="visually-hidden"> bpm</span></span>` : ""}
        ${times ? `<strong class="heart-zone-duration">${safe(duration(times[i]) ?? "—")}</strong>` : ""}</dd></div>`).join("")}</dl>` : "";
    target.innerHTML = (chart || '<p class="muted">No heart-rate trend was recorded for this workout.</p>') + legend +
      (times ? `<p class="notice">Heart-rate data covered ${Math.round(coverage)}% of the workout. ${source}</p>` :
        (chart ? '<p class="notice">There isn’t enough heart-rate or zone data to estimate time in zones.</p>' : ""));
  } catch (error) {
    if (active !== generation || !target.isConnected) return;
    if (error.status === 401 || (error.status === 403 && (viewToken || error.message === "Access not authorised"))) accessLost(error.message);
    else target.textContent = "The heart-rate trend couldn’t load. Reopen the workout to try again.";
  }
}

function detail(id) {
  const s = data?.sessions.find((workout) => workout.id === id);
  if (!s) return;
  $("detail-title").textContent = name(s.title);
  $("detail-date").textContent = `${stamp(s.date)} MYT · ${labels[s.category]} · ${s.source}`;
  const groups = new Map();
  for (const set of s.sets) {
    const key = set.index ?? set.exercise;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(set);
  }
  const main = `<div class="detail-metrics"><span>${safe(duration(s.duration_s) ?? "Duration unavailable")}</span>
    ${s.distance_m == null ? "" : "<span>" + safe(distance(s.distance_m)) + "</span>"}
    ${s.category === "coach" && (!publicMode || data.coach_feedback) ? `<span class="tag ${s.review?.reviewed ? "" : "pending"}">${s.review?.reviewed ? "Reviewed" : "Awaiting review"}</span>` : ""}</div>`;
  const tables = [...groups.values()].map((sets) => {
    const pulse = (rate) => Number.isFinite(rate?.avg) && Number.isFinite(rate?.max) ? `${rate.avg} / ${rate.max}` : "—";
    const cells = [
      { label: "kg", field: "kg" }, { label: "Reps", field: "reps" }, { label: "RPE", field: "rpe" },
      { label: "Time", field: "seconds", render: (value) => value + "s" },
      { label: "Distance", field: "distance_m", render: distance },
      { label: "RIR", field: "rir" },
      { label: "Done (MYT)", field: "completed_at", render: stamp },
      { label: "Set HR (avg / peak bpm)", field: "heart_rate", render: pulse },
      { label: "Rest HR (avg / peak bpm)", field: "rest_heart_rate", render: pulse },
    ].filter(({ field }) => sets.some((set) => set[field] != null));
    return `<section class="exercise"><h3>${safe(sets[0].exercise)}</h3>
      <div class="set-table"><table><thead><tr><th scope="col">Set</th>${cells.map((cell) => `<th scope="col">${cell.label}</th>`).join("")}</tr></thead>
      <tbody>${sets.map((set, i) => `<tr><td>${set.warmup ? "Warm-up" : i + 1}${set.side ? " " + safe(set.side) : ""}</td>
        ${cells.map(({ field, render }) => `<td>${safe(set[field] == null ? "—" : render ? render(set[field]) : set[field])}</td>`).join("")}</tr>`).join("")}
      </tbody></table></div></section>`;
  }).join("");
  const editable = data.role === "owner";
  const review = s.category === "coach" && editable ? `<section class="detail-section"><h3>Coach feedback</h3>
    ${s.review?.reviewed_at ? `<p class="muted">Reviewed ${stamp(s.review.reviewed_at)} MYT</p>` : ""}
    <form id="review-form" data-id="${safe(id)}"><label for="feedback">Notes</label>
      <textarea id="feedback" maxlength="2000" placeholder="Technique or next steps">${safe(s.review?.feedback)}</textarea>
      <label class="checkbox"><input type="checkbox" id="reviewed" ${s.review?.reviewed ? "checked" : ""}> Mark as reviewed</label>
      <button class="primary">Save review</button></form></section>` : s.review?.feedback
      ? `<section class="detail-section"><h3>Coach feedback</h3><p class="coach-feedback">${safe(s.review.feedback)}</p></section>` : "";
  const classification = data.role === "owner" ? `<section class="detail-section"><form id="classification-form" data-id="${safe(id)}">
    <label for="classification">Workout classification</label><select id="classification">
      <option value="">Use routine and activity rules</option>
      ${categories.map((k) => `<option value="${k}">${labels[k]}${k === s.category ? " (current)" : ""}</option>`).join("")}</select>
    <button class="action">Apply classification</button></form></section>` : "";
  $("detail-body").innerHTML = main + appleHealthPanel(s) + tables + review + classification + '<p id="detail-status" class="status" role="status"></p>';
  if (!$("detail").open) $("detail").showModal();
  if (s.apple_health) loadAppleEffort(s.apple_health.id, $("apple-effort"));
}

async function copySummary() {
  const { start, end } = calendarBounds(data, localDay(new Date()));
  const summary = whatsappSummary(data.sessions, month, end, filter, start, activeDay);
  try {
    await navigator.clipboard.writeText(summary);
    if ($("copy")) $("copy").textContent = "Copied";
    $("notice").textContent = "Training summary copied.";
  } catch {
    if (!$("app").hidden) {
      $("summary-text").value = summary;
      $("summary-dialog").showModal();
      $("summary-text").select();
    }
  }
}

async function change(button, action, body, id) {
  button.disabled = true;
  const active = generation;
  try {
    const result = await api(action, body);
    const refreshed = await load();
    if (active !== generation) return;
    if (id && refreshed) detail(id);
    const target = id ? $("detail-status") : $("notice");
    if (target) target.textContent = refreshed ? "Saved." : "Saved. The page couldn’t refresh.";
    return result;
  } catch (error) {
    if (active !== generation) return;
    if (error.status === 401 || (error.status === 403 && (viewToken || error.message === "Access not authorised"))) accessLost(error.message);
    else (id ? $("detail-status") : $("notice")).textContent = error.message;
  } finally { button.disabled = false; }
}

function urlToken(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function closeOwnerSetup() {
  ownerSetup = null;
  $("owner-setup-form").reset();
  $("owner-setup-form").hidden = true;
  $("login-options").hidden = false;
}

async function completeSignIn(url) {
  const home = new URL(redirect);
  if (url.origin !== home.origin || url.pathname !== home.pathname) throw new Error("Paste a callback from this Training Room address.");
  const code = new URLSearchParams(url.hash.slice(1)).get("code") ?? url.searchParams.get("code");
  if (!code || !/^[\w-]{20,128}$/.test(code)) throw new Error("That callback is invalid. Request a new sign-in link.");
  const verifier = stored(verifierKey);
  if (!verifier || Date.now() > verifier.until) {
    $("callback-copy").value = redirect + "#code=" + encodeURIComponent(code);
    $("callback-transfer").hidden = false;
    throw new Error("Copy this sign-in link and return to the app where you requested it.");
  }
  if (verifier.action === "owner_recovery") {
    ownerSetup = { code, verifier: verifier.value, expires: verifier.until };
    $("owner-setup-form").hidden = false;
    $("login-options").hidden = true;
    $("link-help").open = false;
    $("callback-transfer").hidden = true;
    $("callback-copy").value = $("callback").value = $("owner-email").value = "";
    $("login-message").textContent = "";
    $("new-password").focus();
    return;
  }
  const next = await request("exchange", { code, verifier: verifier.value }, null);
  saveSession(next);
  store(verifierKey, null);
  $("callback-copy").value = $("callback").value = $("email").value = "";
  $("callback-transfer").hidden = true;
  await load();
}

async function requestEmailLink(event) {
  event.preventDefault();
  const button = event.submitter;
  const { emailAction } = event.currentTarget.dataset;
  const email = event.currentTarget.querySelector('input[type="email"]').value;
  button.disabled = true;
  $("login-message").textContent = "Requesting a link…";
  try {
    const verifier = urlToken(crypto.getRandomValues(new Uint8Array(32)));
    const challenge = urlToken(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
    store(verifierKey, { value: verifier, until: Date.now() + 30 * 60 * 1000, action: emailAction });
    if (!stored(verifierKey)) throw new Error("Allow browser storage to use email sign-in.");
    await request(emailAction, { email, redirect, challenge }, null);
    if (standalone()) $("link-help").open = true;
    $("login-message").textContent = "If your address is approved, open the latest sign-in link in your email. It may take a minute or two to arrive.";
  } catch (error) {
    $("login-message").textContent = error.message;
  } finally { button.disabled = false; }
}

for (const form of document.querySelectorAll("[data-email-action]")) form.addEventListener("submit", requestEmailLink);

$("owner-login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const username = $("username").value;
  const password = $("password").value;
  $("password").value = "";
  button.disabled = true;
  $("login-message").textContent = "Signing in…";
  const active = generation;
  try {
    const next = await request("owner_password_login", { username, password }, null);
    if (generation !== active) return;
    saveSession(next);
    await load();
  } catch (error) {
    if (generation === active) $("login-message").textContent = error.message;
  } finally { button.disabled = false; }
});

$("owner-setup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const active = generation;
  if (!ownerSetup || Date.now() > ownerSetup.expires) {
    closeOwnerSetup();
    $("login-message").textContent = "Request a new owner setup link.";
    return;
  }
  const password = $("new-password").value;
  if (password !== $("confirm-password").value || [...password].length < 12 || new TextEncoder().encode(password).length > 72) {
    $("login-message").textContent = "Enter matching passwords with at least 12 characters and at most 72 UTF-8 bytes.";
    return;
  }
  const button = event.submitter;
  button.disabled = true;
  $("login-message").textContent = "Saving your password…";
  const { code, verifier } = ownerSetup;
  try {
    const result = await request("owner_password_setup", { code, verifier, password }, null);
    store(verifierKey, null);
    if (generation !== active) return;
    clear("Password saved. Sign in with your owner username and new password.");
    $("username").value = result.username;
    $("password").focus();
  } catch (error) {
    if (generation !== active) return;
    if ([401, 403, 422].includes(error.status)) {
      store(verifierKey, null);
      closeOwnerSetup();
    }
    $("login-message").textContent = error.message;
  } finally { button.disabled = false; }
});

$("cancel-owner-setup").onclick = () => {
  store(verifierKey, null);
  closeOwnerSetup();
  $("login-message").textContent = "";
};
$("callback-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  event.submitter.disabled = true;
  try {
    await completeSignIn(new URL($("callback").value.trim()));
  } catch (error) {
    $("login-message").textContent = error instanceof TypeError ? "Paste the full sign-in link." : error.message;
  } finally { event.submitter.disabled = false; }
});
$("copy-sign-in").onclick = async () => {
  const link = $("callback-copy");
  try {
    await navigator.clipboard.writeText(link.value);
    $("login-message").textContent = "Link copied. Return to Training Room on your home screen and paste it there.";
  } catch {
    link.focus();
    link.select();
    $("login-message").textContent = "Copy the selected link, then paste it into Training Room on your home screen.";
  }
};
$("signout").onclick = () => {
  const access = session?.access_token;
  clear("Signed out.");
  if (access) request("logout", {}, access).catch(() => {});
};
$("refresh").onclick = $("resume-retry").onclick = load;
$("close-detail").onclick = () => $("detail").close();
$("detail").addEventListener("close", () => {
  $("detail-body").replaceChildren();
  $("detail-title").textContent = $("detail-date").textContent = "";
});
$("summary-dialog").addEventListener("close", () => { $("summary-text").value = ""; });
$("private-link-dialog").addEventListener("close", () => {
  $("private-link-url").value = "";
  $("private-link-status").textContent = "";
});
$("copy-private-link").onclick = async () => {
  const field = $("private-link-url");
  try {
    await navigator.clipboard.writeText(field.value);
    $("private-link-status").textContent = "Link copied.";
  } catch {
    field.focus();
    field.select();
    $("private-link-status").textContent = "Copy the selected link.";
  }
};
$("tabs").addEventListener("click", (event) => {
  const button = event.target.closest("[data-tab]");
  if (!button || button.hidden) return;
  tab = button.dataset.tab;
  render();
  window.scrollTo(0, 0);
});
$("content").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.id) detail(button.dataset.id);
  else if (button.dataset.filter) {
    filter = button.dataset.filter;
    render();
    $("content").querySelector(`[data-filter="${filter}"]`).focus();
  } else if (button.dataset.day || button.id === "clear-day") {
    const day = button.dataset.day || activeDay;
    activeDay = day === activeDay ? "" : day;
    if (activeDay) month = activeDay.slice(0, 7);
    render();
    $("content").querySelector(`[data-day="${day}"]`)?.focus({ preventScroll: true });
  } else if (button.id === "copy") copySummary();
  else if (button.dataset.routine) change(button, "approve", { routine_id: button.dataset.routine, enabled: button.dataset.enable === "true" });
  else if (button.dataset.member) change(button, "member", { email: button.dataset.member, enabled: button.dataset.enable === "true" });
  else if (button.dataset.viewLinkId) change(button, "revoke_view_link", { id: button.dataset.viewLinkId });
});
$("content").addEventListener("change", (event) => {
  if (event.target.id === "month") {
    month = event.target.value;
    activeDay = "";
  }
  else if (event.target.id === "exercise") exercise = event.target.value;
  else return;
  render();
  $(event.target.id)?.focus();
});
$("content").addEventListener("submit", async (event) => {
  if (data?.role !== "owner") return;
  if (event.target.id === "private-link-form") {
    event.preventDefault();
    const created = await change(event.submitter, "create_view_link", {
      label: $("private-link-label").value,
      can_review: $("private-link-access").value === "review",
    });
    if (created?.url) {
      $("private-link-url").value = created.url;
      $("private-link-scope").textContent = created.can_review
        ? "Anyone with this link can read your workouts and coach feedback."
        : "Anyone with this link can view your workouts. Copy it now and share it privately.";
      $("private-link-dialog").showModal();
    }
    return;
  }
  if (event.target.id !== "member-form") return;
  event.preventDefault();
  change(event.submitter, "member", { email: $("coach-email").value, enabled: true });
});
$("detail-body").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = event.target.dataset.id;
  if (event.target.id === "review-form") {
    change(event.submitter, "review", { id, feedback: $("feedback").value, reviewed: $("reviewed").checked }, id);
  } else if (event.target.id === "classification-form") {
    change(event.submitter, "classify", { id, category: $("classification").value || null }, id);
  }
});
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !ownerSetup && (publicMode || session || viewToken) && Date.now() - lastCheck > 120000) load();
});
addEventListener("storage", (event) => {
  if (event.key !== storageKey || event.newValue) return;
  if (publicMode || viewToken) session = null;
  else clear("Signed out.");
});

async function handleCallback() {
  const callback = new URL(location.href);
  const fragment = new URLSearchParams(callback.hash.slice(1));
  if (!callback.searchParams.has("code") && !fragment.has("code") &&
      !callback.searchParams.has("error") && !fragment.has("error")) return false;
  publicMode = false;
  clear("", true);
  history.replaceState(null, "", accountAddress);
  if (callback.searchParams.has("code") || fragment.has("code")) {
    try { await completeSignIn(callback); } catch (error) { $("login-message").textContent = error.message; }
  } else {
    $("login-message").textContent = "This sign-in link is invalid or expired. Request a new one.";
  }
  return true;
}

try { sessionStorage.removeItem("training-room-session-v1"); } catch { /* Older portal storage may be unavailable. */ }
$("remember-device").hidden = sharedPagesOrigin;
session = stored(storageKey);
async function openAddress() {
  const view = new URLSearchParams(location.hash.slice(1)).get("view");
  if (view !== null) {
    publicMode = false;
    clear("", true);
    if (sharedPagesOrigin || !/^trv_[A-Za-z0-9_-]{43}$/.test(view)) {
      return closePrivateView("This private view link is invalid or has been revoked.");
    }
    viewToken = view;
    if (await load()) offerInstallGuide();
    return;
  }
  if (await handleCallback()) return;
  publicMode = location.hash !== "#account";
  clear("", true);
  if (publicMode || session) await load();
  if (publicMode) offerInstallGuide();
}
addEventListener("hashchange", openAddress);
if ("serviceWorker" in navigator) {
  pushSetup = navigator.serviceWorker.register("sw.js")
    .then(() => navigator.serviceWorker.ready)
    .then(setupNotifications)
    .catch(() => {});
}
await openAddress();
