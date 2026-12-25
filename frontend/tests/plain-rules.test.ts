// lib/rule-words.ts: a rule code never reaches the screen, and text that only
// looks like one (a vertebra, a pitch) is left as it is. The forms with codes
// are what backend/plans.py, backend/chat.py and backend/tools.py write.
import { describe, expect, it } from "vitest";
import { plainRules } from "@/lib/rule-words";

describe("ordinary text", () => {
  it.each([
    "pain around L4/L5",
    "I had a disc problem at L5/S1 two years ago.",
    "The L4-L5 disc is what they looked at.",
    "The L1 vertebra healed well.",
    "Your lower back (L5) was sore on Monday.",
    "L5 feels stiff today.",
    "P10 is the crux pitch",
    "P30 is the crux pitch, so rest before it.",
    "Belay at P12 (bolted), then P13.",
    "Keep it lighter with the pain in your L5.",
    "Your scan showed a problem at L4 and L5, so keep the week lighter.",
    "With an old injury at L4 I set a lower limit.",
    "V4 and 6a, then a P8 hold.",
    "Easy week: 3 sessions (2 runs, 1 climb).",
  ])("stays as it is: %s", (text) => expect(plainRules(text)).toBe(text));

  it("stays as it is beside a real code", () => {
    expect(plainRules("With pain around L4/L5 I keep week 4 lighter (L2, P27).")).toBe("With pain around L4/L5 I keep week 4 lighter (the rule for lighter weeks).");
  });
});

describe("rule codes", () => {
  it.each([
    // the coach's prompt and the tool description
    ["runs grow at most 10% (L1a, P31).", "runs grow at most 10% (the rule for the longest run)."],
    ["Every 4th week is lighter (L2, P27), and the last two weeks taper before the race (L3, P34).", "Every 4th week is lighter (the rule for lighter weeks), and the last two weeks taper before the race (the rule for the taper)."],
    ["Most running is easy (L8, P36: about 77%).", "Most running is easy (the rule for easy running, about 77%)."],
    ["A taper (L3, P34/P35) is at most 2 weeks.", "A taper (the rule for the taper) is at most 2 weeks."],
    // a line of its own in a bracket keeps its line
    ["Week 4 is lighter.\n\n(L2) It lets you recover.", "Week 4 is lighter.\n\n(the rule for lighter weeks) It lets you recover."],
    // plans.py
    ["week 4 must be a lighter week (kind deload) (L2, P27)", "week 4 must be a lighter week (kind deload) (the rule for lighter weeks)"],
    ["week 2 has 20 km, more than 10% above week 1 (L1b, P29/P30)", "week 2 has 20 km, more than 10% above week 1 (the rule for weekly running)"],
    ["more than 30% above 20 km (L1b, the most the app allows)", "more than 30% above 20 km (the rule for weekly running, the most the app allows)"],
    ["no running in the last 4 weeks to compare with; only L1a applies", "no running in the last 4 weeks to compare with; only the rule for the longest run applies"],
    ["saw the clearest gain at a 41-60% cut (L3)", "saw the clearest gain at a 41-60% cut (the rule for the taper)"],
    ["at most 10% longer [P31 (Frandsen 2025)]", "at most 10% longer [Frandsen 2025]"],
    // what the coach has written in evals
    ["That is an app rule, L2, not research.", "That is an app rule, the rule for lighter weeks, not research."],
    ["The app's default taper 'L3' cuts the volume.", "The app's default taper 'the rule for the taper' cuts the volume."],
    ["It follows from rule L2.", "It follows from the rule for lighter weeks."],
    ["The rules L4 and L5 hold here.", "The rule for hard days in a row and the rule for this week against the last four hold here."],
    ["**L2** gives a lighter week.", "**The rule for lighter weeks** gives a lighter week."],
    ["- L1a: runs grow slowly\n- L2: a lighter week", "- The rule for the longest run: runs grow slowly\n- The rule for lighter weeks: a lighter week"],
  ])("%s", (text, words) => expect(plainRules(text)).toBe(words));

  it.each([
    ["This keeps you under the L1b limit.", "This keeps you under the limit for weekly running."],
    ["It is past your L1b limit.", "It is past your limit for weekly running."],
    ["It stays within the L1a and L1b limits.", "It stays within the limits for the longest run and weekly running."],
    ["The L2 rule says week 4 is lighter.", "The rule for lighter weeks says week 4 is lighter."],
    ["Closer to L1b's limit.", "Closer to the limit for weekly running."],
    ["the **L1b** limit", "the **limit for weekly running**"],
  ])("with an article and a noun: %s", (text, words) => {
    expect(plainRules(text)).toBe(words);
    expect(plainRules(text)).not.toMatch(/the the|rule rule|limit limit/i);
  });
});
