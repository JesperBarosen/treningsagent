"""Generated sentences for value_text: a number that names a week, a year, a
group and so on is never taken as the amount, alone or as the start of
"N to M%"; and clear amounts in the same kind of sentence still pass."""

from itertools import product

import pytest

import rule_proposals

NOUNS = ("week", "day", "month", "year", "season", "session", "table", "figure", "quartile", "tertile", "phase", "group",
         "grade", "stage", "block", "zone", "level", "mesocycle", "arm", "trial", "visit", "lap")
BEFORE_NOUN = ("", "the ", "the training ", "the final ", "a hard ", "each ", "all ")
JOINS = (" to ", "-", "–", " - ", " – ", " and ", " or ")
# (does the noun get an -s, what stands before the label number).
LISTS = ((False, ""), (True, ""), (True, "1 and "), (False, "1 and "), (True, "1, "), (True, "1, 2 and "), (True, "1, 2, and "),
         (True, "1, and "), (True, "1-2 and "), (True, "1–2, "), (True, "1 to "), (True, "1-"), (True, "one and "),
         (True, "1 or "), (True, "1 & "), (True, "1 as well as "), (True, "1 (baseline) and "), (True, "1 through "))
LABELS = (2, 3, 4, 8, 10, 12, 15, 16, 19, 24, 52)
HEADS = ("Training volume was reduced in ", "Weekly increases fell from 20% in ", "Load changed by 20% during ",
         "Tested after ")
TAILS = (" of normal", " in {s} 2", " in {p} 2 and 4", " in {p} 2-3", " in {p} 3-4", "")
RULE = "max_weekly_run_increase"
FLOOR = rule_proposals.NOT_A_LABEL


def takes(number, quote, piece):
    """Whether value_text `piece` passes for `number` percent."""
    try:
        rule_proposals.value_span(RULE, number / 100, quote, piece)
    except ValueError:
        return False
    return True


def by_size_only(noun, before, plural, listed, label, head, tail):
    """The two forms #240 wants accepted, where only the number's size tells an
    amount from a label: "the training group |24 to 60%|" and "20% in week 1
    and |24 to 60%| in week 2". A label from FLOOR up passes there: a known gap."""
    if label < FLOOR:
        return False
    group = noun in ("group", "arm", "phase", "mesocycle") and before in ("the training ", "the final ", "a hard ")
    period = "from 20% in" in head and not before and (plural, listed, tail) in (
        (False, "1 and ", " in {s} 2"), (True, "1-2 and ", " in {p} 3-4"))
    return group and not plural and not listed or period


def label_sentences():
    """Every noun, words before it, list and label, each with 3 of the 168 ways
    to join, start and end the sentence, in turn (all of them take minutes)."""
    ways = list(product(JOINS, HEADS, TAILS))
    every = product(NOUNS, BEFORE_NOUN, LISTS, LABELS)
    for (noun, before, (plural, listed), label), (join, head, tail) in (
            (what, ways[(3 * i + n) * 37 % len(ways)]) for i, what in enumerate(every) for n in range(3)):
        if by_size_only(noun, before, plural, listed, label, head, tail):
            continue
        piece = f"{label}{join}60%"
        after = tail.format(s=noun, p=noun + "s")
        yield label, piece, f"{head}{before}{noun}{'s' * plural} {listed}{piece}{after}"


def test_a_label_number_is_never_the_amount():
    wrong, count = [], 0
    for label, piece, quote in label_sentences():
        count += 1
        wrong += [(p, quote) for p in (piece, str(label)) if takes(label, quote, p)]
    print(f"{count} sentences, {len(wrong)} label numbers accepted")
    assert count > 85_000 and wrong == [], f"{len(wrong)} of {count}: {wrong[:12]}"


def test_a_label_after_the_amount_is_never_the_amount():
    wrong = [(p, quote) for noun, before, (plural, listed), label in product(NOUNS, BEFORE_NOUN, LISTS, LABELS)
             for quote in [f"Volume was cut by 60% in {before}{noun}{'s' * plural} {listed}{label} of the plan"]
             for p in (str(label), f"{listed}{label}", f"{label} of", f"{label}%") if takes(label, quote, p)]
    assert wrong == []


CLEAR = (("Volume was cut by {a} in {x}", 1.0), ("In {x} volume was cut by {a} on average", 1.0),
         ("A reduction of {a} during {x} worked best", 1.0), ("Runners cut volume (by {a}) in {x}", 1.0),
         ("Volume in {x} was about {a} lower", 1.0))
UNCLEAR = ("Volume was cut in {x}, {a} on average", "Volume was cut in {x} {a} on average", "Cut in {x} and {a} in all")


@pytest.mark.parametrize("piece, number", [("40%", 40), ("40 to 60%", 40), ("40-60%", 60), ("40–60%", 40)])
def test_a_clear_amount_in_the_same_sentences_passes(piece, number):
    """So the check can't pass by refusing all. An unclear one may be refused."""
    around = [f"{b}{n}{'s' * plural} {listed}{label}" for n, b, (plural, listed), label in
              product(NOUNS, BEFORE_NOUN, LISTS, (2, 10, 24))]
    for form, floor in CLEAR:
        took = sum(takes(number, form.format(a=piece, x=x), piece) for x in around)
        print(f"clear   {piece:10} {form}: {took} of {len(around)}")
        assert took >= floor * len(around), form
    for form in UNCLEAR:
        took = sum(takes(number, form.format(a=piece, x=x), piece) for x in around)
        print(f"unclear {piece:10} {form}: {took} of {len(around)}")
