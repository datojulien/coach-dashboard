import test from "node:test";
import assert from "node:assert/strict";
import { calendarBounds, exerciseHistory, heartRateZones, inMonth, latestProgrammes, localDay, weekOf, weeksOfMonth, whatsappSummary } from "../docs/model.mjs";

test("Malaysia midnight determines the day and Monday week", () => {
  assert.equal(localDay("2031-03-30T16:00:00Z"), "2031-03-31");
  assert.equal(weekOf("2031-03-31"), "2031-03-31");
  assert.equal(weekOf("2031-04-06"), "2031-03-31");
  assert.equal(weekOf("2031-04-07"), "2031-04-07");
});

test("month history uses the local date and preserves partial and empty weeks", () => {
  assert.equal(inMonth({ date: "2031-03-31T18:00:00Z" }, "2031-04"), true);
  assert.equal(inMonth({ date: "2031-03-31T18:00:00Z" }, "2031-03"), false);
  assert.deepEqual(weeksOfMonth("2031-04", "2031-04-15"), ["2031-03-31", "2031-04-07", "2031-04-14"]);
  assert.deepEqual(weeksOfMonth("2032-02", "2032-03-01").slice(-1), ["2032-02-23"]);
});

test("workout history extends in either direction and includes today", () => {
  const today = "2031-04-08";
  assert.deepEqual(calendarBounds({}, today), { start: today, end: today });
  assert.deepEqual(calendarBounds({ history_start: "2031-01-01", history_end: "2031-03-07" }, today),
    { start: "2031-01-01", end: today });
  assert.deepEqual(calendarBounds({ history_start: "2031-05-01", history_end: "2031-06-15" }, today),
    { start: today, end: "2031-06-15" });
  const { start, end } = calendarBounds({ history_start: "2030-12-26", history_end: "2031-06-15" }, today);
  const sessions = [{ date: "2031-06-15T09:00:00Z", category: "coach", title: "June workout" }];
  assert.match(whatsappSummary(sessions, "2031-06", end, "all", start), /June workout ✅ 15 Jun/);
});

test("WhatsApp copy respects category and date filters and includes empty weeks", () => {
  const sessions = [
    { date: "2031-03-31T10:00:00Z", category: "coach", title: "Old June Test" },
    { date: "2031-04-01T10:00:00Z", category: "coach", title: "Example Push" },
    { date: "2031-04-01T11:00:00Z", category: "cardio", title: "Example Bike" },
  ];
  const copy = whatsappSummary(sessions, "2031-04", "2031-04-08", "coach");
  assert.match(copy, /Example Push ✅ 1 Apr/);
  assert.match(copy, /None recorded/);
  assert.doesNotMatch(copy, /Cardio|Independent|Example Bike|Old June Test/);
});

test("estimated 1RM ignores warmups, high reps and missing weight", () => {
  const sets = [
    { exercise: "Squat", template: "squat", kg: 90, reps: 5 },
    { exercise: "Squat", template: "squat", kg: 300, reps: 2, warmup: true },
    { exercise: "Squat", template: "squat", kg: 50, reps: 18 },
    { exercise: "Squat", template: "squat", kg: null, reps: 15 },
  ];
  const { entries } = exerciseHistory([{ date: "2031-01-01", category: "coach", sets }]).get("squat");
  assert.equal(entries[0].kg, 90);
  assert.equal(entries[0].reps, 5);
  assert.equal(Math.round(entries[0].estimate), 105);
});

test("heart-rate zones follow the saved Watch thresholds", () => {
  const zones = heartRateZones([131, 143, 154, 166]);
  assert.deepEqual(zones.map((zone) => zone.range), ["<131", "131–142", "143–153", "154–165", "166+"]);
  assert.deepEqual(zones.map((zone) => zone.lower), [0, 131, 143, 154, 166]);
  assert.deepEqual(zones.map((zone) => zone.upper), [131, 143, 154, 166, Infinity]);
  assert.deepEqual(heartRateZones([131, 131, 154, 166]), []);
  assert.deepEqual(heartRateZones(null), []);
});

test("programmes select approved versions independently and do not invent assignments", () => {
  const routines = [
    { routine_id: "a", title: "Push 2.9" }, { routine_id: "b", title: "Push 2.10" },
    { routine_id: "c", title: "Pull 2.3" },
  ];
  const result = latestProgrammes(routines, []);
  assert.deepEqual(result.map(({ routine }) => routine?.routine_id), ["b", "c", undefined]);
  assert.equal(result[0].workout, undefined);
});
