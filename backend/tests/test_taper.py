"""L3, the taper (#172, docs/training-plans.md section 5): plans.taper_check
on plain weekly numbers, P34 (Bosquet 2007) and P35 (Wang 2023)."""

import plans

BUILD3 = ["build", "build", "build"]


def check(kinds, km, runs=None, quality=None, base=20.0):
    runs = runs or [3] * len(kinds)
    quality = quality or [1] * len(kinds)
    return plans.taper_check(kinds, km, runs, quality, base)


def test_no_taper_no_findings():
    assert check(BUILD3 + ["deload"], [20, 22, 24, 18]) == ([], [])


def test_a_taper_averages_at_most_60_percent_of_the_last_full_week():
    # Week 3 (24 km) is the last full week: 60% is 14.4 km.
    assert check(BUILD3 + ["taper"], [20, 22, 24, 14.4]) == ([], [])
    violations, _ = check(BUILD3 + ["taper"], [20, 22, 24, 15])
    assert violations == ["the taper in week 4 averages 15.0 km a week, more than 60% of 24 km "
                          "(the last full week): cut running by at least 40% (L3, P34/P35)"]


def test_a_two_week_taper_is_judged_on_its_average():
    """A step down, 70% then 45%: on average 57.5%, inside the 41-60% the papers found best."""
    assert check(BUILD3 + ["taper", "taper"], [20, 22, 24, 16.8, 10.8]) == ([], [])


def test_the_last_full_week_skips_lighter_weeks():
    """A deload week before the taper is not the week to compare with."""
    violations, _ = check(["build", "build", "deload", "taper"], [20, 24, 16, 14])
    assert violations == []  # 14 <= 0.6 * 24
    violations, _ = check(["build", "build", "deload", "taper"], [20, 24, 16, 15])
    assert "of 24 km" in violations[0]


def test_with_no_build_week_first_the_recent_running_is_the_base():
    violations, _ = check(["taper", "build"], [13, 20], base=20.0)
    assert violations == ["the taper in week 1 averages 13.0 km a week, more than 60% of 20 km "
                          "(the last full week): cut running by at least 40% (L3, P34/P35)"]


def test_a_taper_lasts_at_most_two_weeks():
    violations, _ = check(["build", "taper", "taper", "taper"], [30, 16, 12, 8])
    assert violations == ["weeks 2-4 are 3 taper weeks in a row; a taper lasts at most 2 weeks (L3, P34/P35)"]


def test_no_taper_week_is_longer_than_the_one_before():
    violations, _ = check(BUILD3 + ["taper", "taper"], [20, 22, 24, 10, 14])
    assert violations == ["taper week 5 plans more running than week 4: reduce step by step (L3, P34/P35)"]


def test_a_cut_over_60_percent_is_a_note_not_a_violation():
    violations, notes = check(BUILD3 + ["taper"], [20, 22, 24, 8])
    assert violations == []
    assert notes == ["the taper in week 4 cuts running by more than 60%: the papers saw the "
                     "clearest gain at a 41-60% cut (L3)"]


def test_keep_intensity_and_frequency_are_notes():
    violations, notes = check(BUILD3 + ["taper"], [20, 22, 24, 12], runs=[3, 3, 3, 2], quality=[1, 1, 1, 0])
    assert violations == []
    assert notes == [
        "keep intensity in the taper (week 4): fewer km, but keep a short quality session as in "
        "the weeks before (L3, P34)",
        "keep frequency in the taper (week 4): shorter runs rather than fewer runs (L3, P34)",
    ]


def test_without_quality_before_there_is_nothing_to_keep():
    _, notes = check(BUILD3 + ["taper"], [20, 22, 24, 12], quality=[0, 0, 0, 0])
    assert notes == []
