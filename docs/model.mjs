export const zone = "Asia/Kuala_Lumpur";
export const labels = { coach: "Coach", independent: "Independent", cardio: "Cardio" };
export const categories = Object.keys(labels);
const dateKey = new Intl.DateTimeFormat("en-CA", {
  timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
});

export function localDay(date) {
  const parts = Object.fromEntries(dateKey.formatToParts(new Date(date)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
export function plus(day, days) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export function weekOf(day) {
  const weekday = new Date(day + "T00:00:00Z").getUTCDay();
  return plus(day, -((weekday + 6) % 7));
}
export function formatDay(day, options = { day: "numeric", month: "short" }) {
  return new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(new Date(day + "T00:00:00Z"));
}
export function weekTitle(week) {
  const end = plus(week, 6);
  return week.slice(0, 7) === end.slice(0, 7)
    ? formatDay(week, { day: "numeric" }) + "–" + formatDay(end)
    : formatDay(week) + " – " + formatDay(end);
}
export const monthTitle = (month) => formatDay(month + "-01", { month: "long", year: "numeric" });
export const currentWeek = () => weekOf(localDay(new Date()));

export function calendarBounds(history, today) {
  const { history_start, history_end } = history;
  return {
    start: history_start < today ? history_start : today,
    end: history_end > today ? history_end : today,
  };
}

export function monthsBetween(start, end) {
  const result = [];
  let month = start.slice(0, 7);
  while (month <= end.slice(0, 7)) {
    result.push(month);
    const date = new Date(month + "-01T00:00:00Z");
    date.setUTCMonth(date.getUTCMonth() + 1);
    month = date.toISOString().slice(0, 7);
  }
  return result;
}
export function weeksBetween(start, end) {
  const result = [];
  for (let week = weekOf(start); week <= end; week = plus(week, 7)) result.push(week);
  return result;
}
export const inWeek = (session, week) => weekOf(localDay(session.date)) === week;
export const inMonth = (session, month) => localDay(session.date).slice(0, 7) === month;
export function weeksOfMonth(month, end, start = month + "-01") {
  const nextMonth = monthsBetween(month, plus(month + "-01", 35))[1];
  return weeksBetween([month + "-01", start].sort().at(-1), [plus(nextMonth + "-01", -1), end].sort()[0]);
}
export function counts(sessions) {
  const result = { coach: 0, independent: 0, cardio: 0 };
  for (const session of sessions) result[session.category]++;
  return result;
}
export function name(value) {
  return String(value || "Workout").replace(/^(Push|Pull|Legs) Workout /i, "$1 ").split(/\s+/).map((word) =>
    word.length > 2 && word === word.toUpperCase() ? word[0] + word.slice(1).toLowerCase() : word
  ).join(" ");
}
export function splitOf(title) {
  return /^(push|pull|legs)\b/i.exec(title)?.[1].toLowerCase();
}
export function duration(seconds) {
  if (seconds == null) return null;
  if (seconds > 0 && seconds < 60) return "< 1 min";
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
}
export function distance(meters) {
  if (meters == null) return null;
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function heartRateZones(limits) {
  if (!Array.isArray(limits) || limits.length !== 4 ||
    !limits.every((bpm, index) => Number.isInteger(bpm) && bpm > (limits[index - 1] ?? 0))) return [];
  return [0, ...limits].map((lower, i) => {
    const upper = limits[i] ?? Infinity;
    const range = i === 0 ? `<${upper}` : i === limits.length ? `${lower}+` : `${lower}–${upper - 1}`;
    return { lower, upper, range };
  });
}

export function exerciseHistory(sessions) {
  const exercises = new Map();
  for (const session of [...sessions].reverse()) {
    if (session.category === "cardio") continue;
    const groups = new Map();
    for (const set of session.sets) {
      if (set.warmup || !Number.isFinite(set.kg) || set.kg <= 0 || !Number.isInteger(set.reps) || set.reps <= 0) continue;
      const key = set.template || set.exercise;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(set);
    }
    for (const [key, sets] of groups) {
      const ordered = sets.sort((a, b) => b.kg - a.kg || b.reps - a.reps);
      const estimates = ordered.filter((set) => set.reps <= 10)
        .map((set) => set.reps === 1 ? set.kg : set.kg * (1 + set.reps / 30));
      if (!exercises.has(key)) exercises.set(key, { name: ordered[0].exercise, entries: [] });
      exercises.get(key).entries.push({
        date: session.date, kg: ordered[0].kg, reps: ordered[0].reps,
        estimate: estimates.length ? Math.max(...estimates) : null,
      });
    }
  }
  return exercises;
}

export function latestProgrammes(routines, sessions) {
  return ["push", "pull", "legs"].map((split) => {
    const matching = routines.map((r) => ({ ...r, version: /^(push|pull|legs)(?: workout)?\s+(\d+(?:\.\d+)+)$/i.exec(r.title)?.[2] }))
      .filter((r) => splitOf(r.title) === split && r.version);
    matching.sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }) || a.routine_id.localeCompare(b.routine_id));
    const routine = matching[0];
    const workout = routine && sessions.find((s) => s.routine_id === routine.routine_id && s.category === "coach");
    return { split, routine, workout };
  });
}

export function whatsappSummary(sessions, yearMonth, end, filter, start, day = "") {
  const visible = filter === "all" ? categories : [filter];
  const selected = sessions.filter((s) => day ? localDay(s.date) === day : inMonth(s, yearMonth));
  const headings = { coach: "Coach workouts", independent: "Independent workouts", cardio: "Cardio" };
  const weeks = day ? [weekOf(day)] : weeksOfMonth(yearMonth, end, start);
  const sections = weeks.map((week, index) => {
    const groups = visible.map((category) => {
      const lines = selected.filter((s) => inWeek(s, week) && s.category === category)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((s) => "• " + name(s.title).replace(/[\r\n]/g, " ") + " ✅ " + formatDay(localDay(s.date)));
      return `*${headings[category]}*\n${lines.length ? lines.join("\n") : "• None recorded"}`;
    });
    const title = day ? formatDay(day, { weekday: "long", day: "numeric", month: "short" }) : `Week ${index + 1} · ${weekTitle(week)}`;
    return `*${title}*\n\n${groups.join("\n\n")}`;
  });
  return `*Training Tracker*\n${monthTitle(yearMonth)}\n\n${sections.join("\n\n")}`;
}
