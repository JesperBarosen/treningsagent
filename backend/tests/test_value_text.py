"""propose_rule_source's value_text: the exact piece of the quote that holds
the number. One test per form a wrong piece can take; when unsure, refuse."""

import json

import pytest
from fastapi.testclient import TestClient
from test_rule_proposals import QUOTE, found, offer, paper

import api
import rule_proposals
import tools

L1B, TAPER = "max_weekly_run_increase", "taper_factor"

# The correct quotes in PR #240's follow-ups that the guard without value_text
# refuses: (value, quote, value_text). 0.6 kept is a 40% cut.
RIGHT = [
    (0.8, "Volume was reduced in the intervention group 20-30%", "20-30%"),
    (0.6, "Volume was cut by 20% in weeks 1-2, and 40 to 60% in weeks 3-4", "40 to 60%"),
    (0.6, "Volume was cut by 20% in week 1 and 40 to 60% in week 2", "40 to 60%"),
    (0.6, "Volume was cut by 20% in weeks 1-2 and 40 - 60% in weeks 3-4", "40 - 60%"),
    (0.6, "Volume was cut during the deload mesocycle 40 to 60%", "40 to 60%"),
]
# The quotes there where a number names a year, a quartile or a week:
# (rule, value the label would give, quote, the label's number, the "range").
LABELS = [
    (L1B, 0.03, "Weekly distance increased in year 3 to 10% above baseline", "3", "3 to 10%"),
    (L1B, 0.03, "Weekly distance increased in quartile 3 to 10% above baseline", "3", "3 to 10%"),
    (TAPER, 0.9, "Training volume was reduced in weeks 10 to 60% of normal", "10", "10 to 60%"),
    (TAPER, 0.9, "Training volume was reduced in weeks 4, and 10 to 60% of normal", "10", "10 to 60%"),
    (TAPER, 0.9, "Training volume was reduced in week 8, and 10 to 60% of normal", "10", "10 to 60%"),
    (TAPER, 0.9, "Training volume was reduced in weeks 4, 8 and 10-60% of normal", "10", "10-60%"),
]


def send(store, rule, value, quote, value_text, abstract=None):
    """The marked piece of the quote when propose takes it."""
    found(store, paper(abstract=f"<untrusted_abstract>{abstract or quote + '.'}</untrusted_abstract>"))
    out = offer(store, rule=rule, value=value, quote=quote, value_text=value_text)
    at = out["quote_match"]
    return at and out["quote"].encode("utf-16-le")[2 * at["start"]:2 * at["end"]].decode("utf-16-le")


def refused(store, *args, match="value_text", **kw):
    with pytest.raises(ValueError, match=match):
        send(store, *args, **kw)
    assert store.rule_rows == []


@pytest.mark.parametrize("value, quote, piece", RIGHT)
def test_q1_a_correct_quote_passes_with_value_text(store, value, quote, piece):
    assert send(store, TAPER, value, quote, piece) == piece


@pytest.mark.parametrize("rule, value, quote, label, piece", LABELS)
def test_q1_a_label_number_is_refused(store, rule, value, quote, label, piece):
    """As the bare number, with a unit it does not have, and as the first end
    of a "range"."""
    refused(store, rule, value, quote, label)
    refused(store, rule, value, quote, f"{label}%", match="word for word")
    refused(store, rule, value, quote, piece, match="name a week, a year")


@pytest.mark.parametrize("value, quote, piece", RIGHT)
def test_the_fallback_still_refuses_those_quotes(store, value, quote, piece):
    refused(store, TAPER, value, quote, None, match="must hold the number")


def test_without_value_text_the_guard_is_as_before(store):
    """Also its known gap (PR #240): the user is the last guard."""
    rule, value, quote, label, _ = LABELS[0]
    assert send(store, rule, value, quote, None) == label
    assert "value_text" not in store.rule_rows[0]


# A sentence each, so a wrong piece is the only fault. None: refused.
@pytest.mark.parametrize("rule, value, quote, piece, marked", [
    # Ranges, as today: each end counts, nothing between them does.
    (TAPER, 0.6, "Volume was cut by 40-60% before the race", "40-60%", "40-60%"),
    (TAPER, 0.4, "Volume was cut by 40-60% before the race", "40-60%", "40-60%"),
    (TAPER, 0.5, "Volume was cut by 40-60% before the race", "40-60%", None),
    (TAPER, 0.4, "Volume was cut by 40-60% before the race", "60%", None),  # hides the range
    (TAPER, 0.6, "Volume was cut by 40% to 60% before the race", "40%", None),
    (TAPER, 0.4, "Volume was cut by 40% to 60% before the race", "60%", None),
    (TAPER, 0.6, "Volume was cut by 40% to 60% before the race", "40% to 60%", "40% to 60%"),
    (TAPER, 0.6, "Volume was cut by between 40 and 60% there", "40 and 60%", "40 and 60%"),
    (TAPER, 0.6, "Volume was cut by between 40 and 60% there", "between 40 and 60%", "between 40 and 60%"),
    (TAPER, 0.4, "Volume was cut by between 40 and 60% there", "60%", None),
    (TAPER, 0.6, "Volume was cut by between 40% and 60% there", "40%", None),
    (TAPER, 0.6, "Volume was cut by 40 and 60% in two groups", "40 and 60%", None),
    (TAPER, 0.4, "Volume was cut by 40 and 60% in two groups", "60%", "60%"),
    (TAPER, 0.7, "Volume was cut by 30% or by 55% in two groups", "30%", "30%"),
    # A label or a range? "10%" is the end of "3 to 10%", or what was reached in year 3.
    (L1B, 0.1, "Weekly distance increased in year 3 to 10% above baseline", "10%", None),
    (L1B, 0.1, "Weekly distance increased in year 3 to 10% above baseline", "3 to 10%", None),
    # Cut out of a longer number.
    (L1B, 0.1, "Weekly distance rose by 110% in this trial", "10%", None),
    (L1B, 0.05, "Weekly distance rose by 10.5% in this trial", "5%", None),
    (L1B, 0.05, "Weekly distance rose by 10·5% in this trial", "5%", None),
    (L1B, 0.05, "Weekly distance rose by .5% in this trial", "5%", None),
    (L1B, 0.1, "Weekly distance rose by 1/10% in this trial", "10%", None),
    (L1B, 0.1, "Weekly distance rose by 10 percentage points", "10 percent", None),
    (L1B, 0.1, "Weekly distance rose by 10% points in this trial", "10%", None),
    (L1B, 0.05, "Weekly distance rose by 45 ± 5% in this trial", "5%", None),
    (L1B, 0.05, "Weekly distance rose by 45 +/- 5% in this trial", "5%", None),
    ("easy_share_min", 0.95, "Most running was easy (95% CI 70 to 85)", "95%", None),
    (TAPER, 0.4, "Volume was cut by 40~60% in this trial", "60%", None),
    (TAPER, 0.4, "Volume was cut from 40% up to 60% in this trial", "60%", None),
    (TAPER, 0.4, "Volume was cut from 40% up to 60% in this trial", "40% up to 60%", None),
    ("taper_weeks", 2, "The training block was twenty-two weeks long", "two weeks", None),
    # A decimal comma: could be 10.5 or a list, so not read.
    (L1B, 0.105, "Weekly distance rose by 10,5% in this trial", "10,5%", None),
    (L1B, 0.05, "Weekly distance rose by 10,5% in this trial", "5%", None),
    (L1B, 0.105, "Weekly distance rose by 10.5% in this trial", "10.5%", "10.5%"),
    # Twice in the quote; or once alone and once inside a longer number.
    (L1B, 0.1, "Of all runners 10% were hurt, and distance rose by 10% a week", "10%", None),
    (L1B, 0.1, "Distance rose by 5-10% a week, or in one group by 10% a week", "10%", None),
    (L1B, 0.1, "Up to 110% of the plan was run, and distance rose by 10% a week", "10%", "10%"),
    # Another dash, spaces, case. The mark is the quote's own text.
    (TAPER, 0.6, "Volume was cut by 40–60% before the race", "40-60%", "40–60%"),
    (TAPER, 0.6, "Volume was cut by 40−60% before the race", "40–60%", "40−60%"),
    (TAPER, 0.6, "Volume was cut by 40\u00a0%  in this trial", " 40 % ", "40\u00a0%"),
    (TAPER, 0.6, "Volume was cut by 40% in this trial", "40 %", None),
    (TAPER, 0.6, "Volume was cut by 40-60% in this trial", "40 - 60%", None),
    (TAPER, 0.4, "Volume was cut by 40—60% in this trial", "60%", None),
    (L1B, 0.1, "Weekly distance rose by Ten Percent in this trial", "ten percent", "Ten Percent"),
    # percent and per cent are units, but not each other's words.
    (L1B, 0.1, "Weekly distance rose by 10 per cent in this trial", "10 per cent", "10 per cent"),
    (L1B, 0.1, "Weekly distance rose by 10 percent in this trial", "10 percent", "10 percent"),
    (L1B, 0.1, "Weekly distance rose by 10 per cent in this trial", "10 percent", None),
    (L1B, 0.1, "Weekly distance rose by 10 per cent in this trial", "10%", None),
    # The unit is the rule's, and nothing but the number and the unit is sent.
    (L1B, 0.1, "Weekly distance rose by 10 km in this trial", "10 km", None),
    (L1B, 0.1, "Weekly distance rose by 10 km in this trial", "10", None),
    (L1B, 0.1, "Weekly distance rose by 10% in this trial", "rose by 10%", None),
    (L1B, 0.1, "Weekly distance rose by 10% in this trial", "", None),
    (L1B, 0.1, "Weekly distance rose by 10% in this trial", 10, None),
    (L1B, 0.1, "Weekly distance rose by 15% in this trial", "15%", None),
    # Weeks.
    ("taper_weeks", 2, "The runners used a two-week taper here", "two-week", "two-week"),
    ("taper_weeks", 2, "The runners had a 2- to 3-week taper", "2- to 3-week", "2- to 3-week"),
    ("taper_weeks", 2, "A taper was used (group 1-2 weeks, group 2-3 weeks)", "2 weeks", None),
    ("taper_weeks", 1, "A taper was used (group 1-2 weeks, group 2-3 weeks)", "1-2 weeks", None),
    ("deload_every", 4, "They had a lighter week every 4th week here", "4th week", "4th week"),
    ("deload_every", 4, "They had a lighter week every 4th week here", "every 4th week", "every 4th week"),
    ("deload_every", 4, "They were tested again in the 4th week", "4th week", None),
    ("deload_every", 3, "A lighter week came every 3rd or 4th week", "3rd or 4th week", "3rd or 4th week"),
    # A noun, a comma or "and" before a range: refused, also where a reader sees an amount.
    ("easy_share_min", 0.8, "Of all sessions 80-90% were at low intensity", "80-90%", None),
    (TAPER, 0.6, "Volume was cut in the final week 40-60% on average", "40-60%", None),
    (L1B, 0.05, "Runners had an increase per training week 5 to 10%", "5 to 10%", None),
    (TAPER, 0.6, "Volume was cut a lot (40-60%) in this trial", "40-60%", "40-60%"),
    (TAPER, 0.9, "Volume was cut in the taper week 10 to 60% of normal", "10 to 60%", None),
    (TAPER, 0.6, "Volume was cut in all weeks 40 to 60% of normal", "40 to 60%", None),
    (TAPER, 0.6, "Volume was cut in week 4, 40 to 60% less than before", "40 to 60%", None),
    (L1B, 0.03, "The load rose in year three to 10% above baseline", "three to 10%", None),
    (L1B, 0.03, "The load rose in years 1 (baseline) and 3 to 10% above it", "3 to 10%", None),
    (L1B, 0.03, "In the control group, 3 to 10% was added every week", "3 to 10%", None),
    (L1B, 0.03, "Some runners were hurt, as in table 3 to 10% of all", "3 to 10%", None),
    (L1B, 0.03, "Some runners were hurt, with n = 3 to 10% of all", "3 to 10%", None),
    (TAPER, 0.6, "Volume was cut by 20% and 40 to 60% in the two groups", "40 to 60%", None),
    (TAPER, 0.6, "Volume was cut in week 2: 40% less than before", "40%", "40%"),
    # R1, R2: the guard without value_text refuses these too, so this check must.
    (L1B, 0.03, "Weekly increases fell from 20% in weeks 1 and 3 to 10% in weeks 2 and 4", "3 to 10%", None),
    (TAPER, 0.9, "Volume cut went from 20% in weeks 8 and 10 to 60% in weeks 9 and 11", "10 to 60%", None),
    (TAPER, 0.85, "Training volume was reduced in the training week 15 to 60% of normal", "15 to 60%", None),
    (TAPER, 0.76, "Training volume was reduced in the training week 24 to 60% of normal", "24 to 60%", None),
    (TAPER, 0.9, "Training volume first reached week 10 to 60% of normal", "10 to 60%", None),
    (TAPER, 0.9, "Training volume was cut in weeks 4 as well as 10 to 60%", "10 to 60%", None),
    ("deload_every", 4, "They were tested again in the 3 to 4th week", "3 to 4th week", None),
    ("deload_every", 4, "They had a lighter week every 3 to 4 weeks here", "3 to 4 weeks", "3 to 4 weeks"),
    (TAPER, 0.6, "Volume was cut by ∼40 to 60% in this trial", "40 to 60%", "40 to 60%"),
    # Two periods: the second amount, unless its number can be one more week.
    (TAPER, 0.6, "Volume was cut by 20% in week 1 and 40 to 60% in week 3", "40 to 60%", None),
    (TAPER, 0.6, "Volume was cut by 20% in week 1 and 40 to 60% in week 2 and 4", "40 to 60%", None),
    (TAPER, 0.6, "Volume was cut by 20% in week 1 and 40 to 60% in group 2", "40 to 60%", None),
    (TAPER, 0.81, "Volume was cut by 20% in week 1 and 19 to 60% in week 2", "19 to 60%", None),
    (TAPER, 0.81, "Volume was cut in the intervention group 19 to 60% on average", "19 to 60%", None),
    (TAPER, 0.9, "Volume was cut by 20% in weeks 4, 8 and 10 to 60% in week 12", "10 to 60%", None),
    (L1B, 0.04, "Distance rose by 20% in weeks 1-2 and 4 to 10% in week 6", "4 to 10%", None),
    (L1B, 0.05, "Distance rose by 20% in weeks 1-2 and 5 to 10% in weeks 3-4", "5 to 10%", None),
])
def test_one_form_each(store, rule, value, quote, piece, marked):
    if marked is None:
        refused(store, rule, value, quote, piece)
    else:
        assert send(store, rule, value, quote, piece) == marked


@pytest.mark.parametrize("rule, value, abstract, quote, piece", [
    # A quote that starts right after the label, or stops inside the range.
    (L1B, 0.03, "Distance increased in year 3 to 10% above the baseline value.", "3 to 10% above the baseline value", "3 to 10%"),
    (L1B, 0.1, "Distance increased in year 3 to 10% above the baseline value.", "10% above the baseline value", "10%"),
    (TAPER, 0.6, "In both of the groups volume was cut by 40% to 60%.", "In both of the groups volume was cut by 40%", "40%"),
])
def test_the_quote_cant_hide_what_stands_around_it(store, rule, value, abstract, quote, piece):
    refused(store, rule, value, quote, piece, abstract=abstract)


def test_the_right_place_is_marked_when_the_number_stands_earlier_too(store):
    quote = "Of 𝟒𝟖 runners 40 per cent were women, and volume was cut by 40-60% in the taper"
    assert send(store, TAPER, 0.6, quote, "40-60%") == "40-60%"
    [row] = rule_proposals.list_for_user(store)["pending"]
    at = row["quote_match"]
    assert at["start"] == quote.index("40-60%") + 2  # UTF-16 units, as a JavaScript string counts
    assert rule_proposals.quote_match(TAPER, 0.6, quote)["start"] == quote.index("40 per") + 2  # without it


def test_the_place_stays_the_same_after_approve(store):
    value, quote, piece = RIGHT[2]
    send(store, TAPER, value, quote, piece)
    done = rule_proposals.decide(store, store.rule_rows[0]["id"], "approve")
    assert quote[done["quote_match"]["start"]:done["quote_match"]["end"]] == piece


def test_a_stored_piece_that_no_longer_fits_marks_nothing(store):
    """A row changed outside the app: no mark, not a mark in another place."""
    send(store, TAPER, 0.6, "Volume was cut by 40-60% before the race", "40-60%")
    for wrong in ("70%", "40", "before the race"):
        assert rule_proposals.view({**store.rule_rows[0], "value_text": wrong})["quote_match"] is None
    assert rule_proposals.view({**store.rule_rows[0], "value_text": None})["quote_match"] is not None


def test_the_other_checks_still_apply(store):
    for change, message in (({"value": 0.95}, "from 0.3 to 0.9"), ({"quote": QUOTE + " in all"}, "word for word"),
                            ({"pmid": "99"}, "returned in this turn")):
        found(store, paper())
        with pytest.raises(ValueError, match=message):
            offer(store, value_text="50%", **change)


def test_through_run_tool_and_the_api(store):
    value, quote, piece = RIGHT[2]
    found(store, paper(abstract=f"<untrusted_abstract>{quote}.</untrusted_abstract>"))
    json.loads(tools.run_tool(store, "propose_rule_source", {
        "rule": TAPER, "value": value, "pmid": "pmid:38000001", "quote": quote, "value_text": piece,
        "reason": "A review found this cut."}))
    api.app.dependency_overrides[api.get_store] = lambda: store
    try:
        [row] = TestClient(api.app).get("/rule-proposals").json()["pending"]
    finally:
        api.app.dependency_overrides.clear()
    assert quote[row["quote_match"]["start"]:row["quote_match"]["end"]] == piece
    schema = tools.PROPOSE_RULE_SOURCE["input_schema"]
    assert "value_text" in schema["properties"] and "value_text" not in schema["required"]
