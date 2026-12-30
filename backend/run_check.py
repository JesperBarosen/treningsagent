"""Whether an answer suggests a run that is longer than the plan limits allow.

The system prompt holds the most km for one more run on each day (plans.run_room), but
the coach goes past it now and then, mostly when it names two runs and does not take the
first from the second. The limits of a week do not see that two days stand next to each
other, so the day after a hard run has a limit of its own (plans.AFTER_HARD). A limit on load is a safety rule, so the chat loop checks the
answer here, in code: which runs it suggests, on which day, and whether each fits on top
of the log and of the other runs in the same answer.

Only runs that the answer puts on a day are checked, with simple patterns in English and
Norwegian. What was run, a race, a limit and a run of the plan are no suggestion. A miss
leaves the answer as it is, a false alarm costs one more model call.

A plan of the user's own is the exception to "a run of the plan": nobody held it to the limits.
So a run in it that is too long now is checked too (own_plan): the answer names what the plan has
and what fits. While something hurts, it does not offer the planned length at all.
"""

import re
from datetime import date, timedelta

import plan_limits
import plans

SPARE = 0.3  # km over the limit that is only a rounded number
AHEAD = 14   # days ahead that a run is checked
_DAYS = [("mon", "mandag"), ("tues?", "tirsdag"), ("wed(?:nes)?", "onsdag"), ("thu(?:rs)?", "torsdag"),
         ("fri", "fredag"), ("sat(?:ur)?", "lørdag"), ("sun", "søndag")]
_DAY = re.compile("|".join([r"\b(?P<today>today|tonight|i dag|i kveld)\b(?!'s)", r"\b(?P<overmorrow>(?:the )?day after tomorrow|i overmorgen)\b", r"\b(?P<tomorrow>tomorrow|i morgen)\b",
                            *(rf"\b(?P<d{n}>{en}day|{no})(?:s|en|'s)?\b" for n, (en, no) in enumerate(_DAYS))]), re.I)
_MONTHS = ["jan", "feb", "mar", "apr", "ma[iy]", "jun", "jul", "aug", "sep", "o[ck]t", "nov", "de[cs]"]
_MONTH = "|".join(rf"(?P<m{n}>{m})" for n, m in enumerate(_MONTHS, 1))
_DATE = re.compile(rf"^[\s,(]*(?:the |den )?(?P<n>\d{{1,2}})(?:st|nd|rd|th|\.)? ?(?:of )?(?:{_MONTH})", re.I)
_DATE_US = re.compile(rf"^[\s,(]*(?:{_MONTH})[a-z]* (?P<n>\d{{1,2}})\b", re.I)
_DATE_ISO = re.compile(r"^[\s,(]*(\d{4}-\d\d-\d\d)\b")  # as the tools write it
_NUMBER = r"\d+(?:[.,]\d+)?"
_KM = re.compile(rf"(?<![\d.,])({_NUMBER})(?: ?(?:-|–|to|til) ?({_NUMBER}))? ?(?:km|kilomet\w*)\b(?! ?(?:/|per|an?\b|i uka|i uken)(?! \w*bit))", re.I)
_MIN = re.compile(rf"(?<![\d.,x])({_NUMBER})(?: ?(?:-|–|to|til) ?({_NUMBER}))?[ -]?min(?:utes?|utter)?\b", re.I)
_RUN = re.compile(r"\b(?:run|runs|running|jog\w*|hill\w*|tempo\w*|interval\w*|strides|løp\w*|jogg\w*|bakke\w*|intervall\w*|(?:rolig )?langtur\w*)\b", re.I)
# What was, what is usual, what the user asked, and what the answer advises against.
_NO_ADVICE = re.compile(
    r"\b(?:you(?:'ve| have)? (?:ran|run|did|logged)|ran|was|were|logged|counted|mentioned|nevnte|ago|siden|(?:last|forrige|siste?) (?:mon|tues|wednes|thurs|fri|satur|sun|man|tirs|ons|tors|fre|lør|søn)\w*|"
    r"usual week|a week|per week|weekly|week (?:totals?|comes to|adds up)|this week so far|race|du løp|har løpt|løpte|var|loggført\w*|"
    r"i uka|i uken|konkurranse\w*|(?:instead of|rather than)(?=[^.;,]{0,30}\d| (?:(?:a|the|your) )?run)|avoid|too (?:much|long|far)|(?<!no )(?<!not )more than|over|above|"
    r"(?<!no )(?<!not )longer than(?! your usual)|"
    rf"your {_NUMBER} km|(?:after|etter) (?:(?:the|your|a|den|de) )?{_NUMBER} km|(?:in|from) (?:your|the) log\b|(?:log|records?)(?: still)? shows?|already|draft\w*|ready to|klar til|utkast\w*|lagre\w*|har gjort|"
    r"(?:usual|vanlig) (?:run|økt|løpetur|tur) (?:is|er)|(?:no|not a|ingen) (?:runs?|running|løp\w*|løpetur\w*)|"
    r"i stedet for|hopp over|unngå|for (?:mye|langt)|(?<!ikke )mer enn|lenger enn|bike|cycl\w*|swim\w*|walk of|sykl\w*|svøm\w*|gåtur|"
    r"climb(?:ing|ers?|ed)|(?<!steep )(?<!steepest )(?<!any )(?<!the )climbs?|klatr\w*|planned|planlagt|(?:the|your|this) plan|planen|half[- ]marathon|halvmaraton)\b|"
    rf"(?:\b(?:not|never|ikke|aldri)|n't)\b(?! (?:more|mer))[^,.;]{{0,25}}?{_NUMBER} ?km|\?", re.I)
# About what was, when it stands before the km ("your longest recent run is 12 km", not "up to 12 km, as your recent runs").
_PAST = re.compile(r"\b(?:last(?! \d+(?:[.,]\d+)? ?(?:km|min))|previous|earlier|recent|average|forrige|siste?(?! \d)|tidligere|snitt\w*)\b", re.I)
_SUM = re.compile(r"\b(?:in total|in all|together|across all|all (?:your )?runs|combined|alle løp\w*|totalt|til sammen|i alt)\b", re.I)  # of the week, when the sentence has no day
_LIMIT = re.compile(r"\b(?:at most|up to|no more than|not more than|ikke mer enn|under|below|max\w*|allows?|limit|room|fits|høyst|opptil|inntil|under|maks\w*|grense\w*|plass)\b", re.I)
_OR = re.compile(r"\b(?:or|eller|either|enten|alternativ\w*|another option|instead|drop|skip|i stedet|dropp\w*)\b", re.I)
_EITHER_NUMBER = re.compile(r"\d (?:or|eller) \d")  # "effort 4 or 5" is no choice between runs
_MORE = re.compile(r"\b(?:add(?:ing)? (?:one|a|an)|one (?:more|extra)|an? (?:extra|third|fourth)|legg(?:e)? til (?:en|ett?)|en (?:ekstra|tredje|fjerde)|"
                   r"én (?:ekstra|til))(?: (?!rest)[\w-]+){0,3} (?:run|jog|løpetur|tur|økt)\b|\b(?:optional|valgfri) (?:third|fourth|extra|tredje|fjerde|ekstra)", re.I)

# A hard run. "Hills" alone can be the ground of an easy run ("take the hills gently").
_HARD = re.compile(r"\b(?<!after a )(?:hill (?:repeat|rep|sprint|session|workout|interval)s?|hills on (?=(?:next )?\w+da[yg]\b)|days? hills|days?'s hills|interval\w*|"
                   r"(?<!easy )(?<!rolig )(?<!steady )(?<!jevnt )tempo(?: (?:run|session|work|workout|block|interval)\w*|økt\w*|løp\w*|tur\w*|(?=[,:(]| \d))|threshold|fartlek|"
                   r"hard (?:run|session|workout)|\d+ ?(?:x|×) ?\d+[^.;]{0,40}?\b(?:uphill|hard)|bakkedrag\w*|bakkeintervall\w*|bakkeøkt\w*|terskel\w*|hard (?:økt|løpetur))", re.I)
_A_RUN = re.compile(r"hill|bakke|run|løp", re.I)  # a hard one that is plainly a run, also with another sport in the sentence
_SPORT = re.compile(r"\b(?:climbing|boulder\w*|board\w*|hangboard\w*|strength|weights|sets|core|bik\w*|cycl\w*|spin\w*|row\w*|swim\w*|pool|elliptical|ski\w*|yoga|klatr\w*|buldr\w*|styrke\w*|sykl\w*|svøm\w*|ellipse\w*)\b", re.I)
_NOT_HARD = re.compile(r"\b(?:no|not|never|without|ingen|ikke|uten)(?: \w+)? $", re.I)
_HARD_ONE = r"(?:hills?|hill \w+|intervals?|tempo\w*|hard|repeats|bakke\w*|intervall\w*|terskel\w*)\b"
# The long run in place of the hard one: "drop the Tuesday hills", "without the hill repeats", "instead of hill repeats".
_SWAP = re.compile(rf"(?<!not )(?<!n't )\b(?:instead of|rather than|drop|skip|swap|without|leave out|i stedet for|dropp|hopp over|uten) (?:[\w']+ ){{0,3}}?{_HARD_ONE}|\b{_HARD_ONE} (?:\w+ ){{0,2}}?(?:dropped|skipped)\b", re.I)
# "Other ways to keep the longer run: ...": from here on, a longer run stands in place of the one on the day after the hard run.
_OPTIONS = re.compile(r"\b(?:(?:other|two|three|2|3) (?:\w+ )?(?:ways?|options?|choices)|if you (?:want|prefer|would rather|still want)\b[^.\n]{0,30}\b(?:long|longer|full|\d+ ?km))\b", re.I)
_LONG = re.compile(r"\b(?:long|longer|full) (?:\w+ )?run\b", re.I)
# "Up to 12 km, the longest you ran in the last 30 days": what stands after the comma is no other run.
_AS_LONG = re.compile(rf"({_NUMBER} ?km),? \(?(?:(?:which|that) is |about )?(?:the|your) (?:longest|most|same)(?: (?:run|distance))?(?: that)? (?:you(?:'ve| have)? (?:ran|run|did|logged)|of|in|from)\b[^,.;)\n]*\)?", re.I)
_YESTERDAY = re.compile(rf"\b(?:yesterday's|gårsdagens) {_NUMBER} ?km\b(?: run| løpetur| tur)?", re.I)
# "90% of your usual 10 km" is a run of 9 km, not of 10.
_SHARE = re.compile(rf"(?:({_NUMBER}) ?(?:%|percent|prosent)|(half)|(three[- ]quarters)|(two[- ]thirds)) (?:of|av) (?:your|the|a|din|den) (?:usual|normal|vanlige?) (?:run |distance |tur )?(?:of |på )?({_NUMBER}) ?km", re.I)
_REASON = re.compile(rf",? (?:since|because|as|fordi|siden) (?:your|den) (?:longest|lengste)\b(?: \w+){{0,12}}? (?:is|was|er|var) (?:about )?{_NUMBER} ?km\b", re.I)
_MOVE = re.compile(r"\b(?:move|moving|flytt\w*) (?:it|that|this|den|(?:the|your|den) (?:\w+ ){0,3}?(?:run|langtur\w*|løpetur\w*|tur\w*))\b", re.I)  # the long run on another day: in place of the run on the day after the hard one
_OR_REST = re.compile(r",? \b(?:or|eller) (?:take |ta )?(?:a |an |en )?(?:full |extra )?(?:rest|hvile?|hviledag)(?: day)?\b(?: (?:if|hvis)\b[^,.;\n]*)?", re.I)  # a run that they may leave out is still a run
_EASY_MIN = re.compile(r"min(?:utes?|utter)?,? (?:very )?(?:easy|rolig)(?= *(?:[,.;()]|$|\n)| (?:at|pace|effort|i|på)\b)", re.I)  # "Sunday: 30 min easy", in an answer about runs

_OTHER = re.compile(r"\b(?:walk\w*|hik\w*|gå|gåtur\w*|strength|styrke\w*|yoga|mobility|stretch\w*|rest|hvile?|tøy\w*|after (?:the|your) run|etter løpe\w*|before (?:the|your) run|før løpe\w*)\b", re.I)  # minutes that are not the run's

_EN, _NO = ({"one": 1, "a": 1, "two": 2, "three": 3, "four": 4, "five": 5}, {"en": 1, "én": 1, "to": 2, "tre": 3, "fire": 4, "fem": 5})
_COUNT = {**_EN, **_NO, **{str(n): n for n in range(1, 6)}}
_RUNS = re.compile(rf"\b(?:(?P<n>{'|'.join(_EN)}|[1-5]) (?:[\w-]+ ){{0,3}}?(?:runs?|jogs?)|(?P<no>{'|'.join(_NO)}|[1-5]) (?:[\w-]+ ){{0,3}}?(?:løp|løpeturer|løpetur|turer|tur|økter|økt))(?: (?:of|at|on|på|med|à))?(?: (?:about|around|up to|roughly|ca\.?|rundt|omtrent|opptil))? "
                   rf"(?P<km>{_NUMBER})(?: ?(?:-|–|to|til) ?(?P<to>{_NUMBER}))? ?km", re.I)


def _num(text: str) -> float:
    return float(text.replace(",", "."))


def _day_of(found: re.Match, after: str, today: date) -> date | None:
    """The day a word names: the next one of that name, or the date behind it. None for a day that is not ahead."""
    if found["today"]:
        return today
    if found["tomorrow"] or found["overmorrow"]:
        return today + timedelta(days=1 if found["tomorrow"] else 2)
    weekday = next(n for n in range(7) if found[f"d{n}"])
    day = today + timedelta(days=(weekday - today.weekday()) % 7)
    if iso := _DATE_ISO.match(after):
        try:
            day = date.fromisoformat(iso[1])
        except ValueError:
            return None
        return day if today <= day < today + timedelta(days=AHEAD) else None
    if exact := _DATE.match(after) or _DATE_US.match(after):
        month = next(n for n in range(1, 13) if exact[f"m{n}"])
        try:
            return next((d for d in (date(year, month, int(exact["n"])) for year in (today.year, today.year + 1))
                         if today <= d < today + timedelta(days=AHEAD)), None)
        except ValueError:
            return None
    return day


def _next_parts(line: str) -> list[float]:
    """The distances after "then" or "and" in a list line about one run: "2 km easy, then 8 km steady" is no run of 2 km."""
    out = []
    for n, sentence in enumerate(re.split(r"(?<=[.!?;])\s+", line)):
        # Another day, what was run, or what to avoid is not about this run.
        if len(list(_DAY.finditer(sentence))) > (n == 0) or _NO_ADVICE.search(sentence) or _PAST.search(sentence):
            continue
        for clause in re.split(r",\s+", sentence):
            if _SUM.search(clause) or _WEEK.search(clause) or _OR.search(_EITHER_NUMBER.sub("", clause)):
                continue
            out += [_num(m[2] or m[1]) for m in _KM.finditer(clause)
                    if _JOINED.search(clause[:m.start()]) and not _OTHER.search(clause[m.end():])]
    return out


def _km(text: str, pace: float | None, at: int = 0, a_run: bool = False) -> float | None:
    """The distance nearest to `at` (where the day stands), or the first minutes at the usual pace when it is about a run
    (`a_run`: it is, without the word)."""
    if found := min(_KM.finditer(text), key=lambda m: min(abs(m.start() - at), abs(m.end() - at)), default=None):
        return _num(found[2] or found[1])
    if pace and (a_run or _RUN.search(text)) and not _OTHER.search(text) and (first := _MIN.findall(text)):
        return _num(first[0][1] or first[0][0]) / pace
    return None


def _is_session(line: str) -> bool:
    """Whether the whole line is about one day: "- Tuesday: ...", "Next Tuesday: ..." or "Hilly long run on Wednesday: ..."."""
    if re.match(r"\s*(?:[-•]|\d+[.)])?\s*\W{0,2}" + f"(?:{_DAY.pattern})", line, re.I) or re.match(
            r"\s*(?:[-•]|\d+[.)])?\s*(?:next|this|on|neste|på) " + f"(?:{_DAY.pattern})" + r"[^.!?:\n]{0,50}:(?=\s)", line, re.I):
        return True
    head = re.match(r"[^:.!?\n]{1,60}:(?=\s)", line)
    return bool(head and _RUN.search(head[0]) and len(_DAY.findall(head[0])) == 1 and not _OR.search(head[0]))


def _dated(reply: str, today: date) -> dict[int, date]:
    """The weekdays that the answer gives a date once: "Sunday 3 January" makes every later "Sunday" that one."""
    dated: dict[int, date] = {}
    for m in _DAY.finditer(reply):
        after = reply[m.end():m.end() + 25]
        if not (m["today"] or m["tomorrow"] or m["overmorrow"]) and (_DATE.match(after) or _DATE_US.match(after)) and (day := _day_of(m, after, today)):
            dated.setdefault(day.weekday(), day)
    return dated


def _share(m: re.Match) -> str:
    part = _num(m[1]) / 100 if m[1] else 0.5 if m[2] else 0.75 if m[3] else 2 / 3
    return f"{part * _num(m[5]):.1f} km"


def _plain(reply: str, usual: float | None = None) -> str:
    """The answer without marks, and with only the numbers that can be a run."""
    reply = reply.replace("’", "'").replace("*", "")
    if usual:  # "Monday and Thursday at your usual distance"
        reply = _USUAL.sub(lambda m: m[0] if _LESS.search(m.string[:m.start()]) else f"{_AS_USUAL}{usual:g} km", reply)
    return _OR_REST.sub("", _REASON.sub("", _AS_LONG.sub(r"\1", _SHARE.sub(_share, _YESTERDAY.sub("", _SAME.sub(r"\1", reply))))))


def hard_days(reply: str, today: date, named_only: bool = False) -> list[tuple[date, int]]:
    """The days that the answer (_plain) gives a hard run, also one without km or minutes, and where in the text each stands.
    `named_only`: also a hard run that it advises against."""
    dated, out, start, after_next = _dated(reply, today), [], 0, False
    for line in reply.split("\n"):
        after_next = after_next or bool(re.search(r"\bnext week\b|\bneste uke\b", line, re.I))
        first = _DAY.search(line)
        here = first if first and _is_session(line) else None  # the day of a list line
        at = 0
        for sentence in re.split(r"(?<=[.!?;])\s+", line):
            begin = line.index(sentence, at)
            at = begin + len(sentence)
            found = [h for h in _HARD.finditer(sentence) if not _NOT_HARD.search(sentence[:h.start()]) and (_A_RUN.search(h[0]) or not _SPORT.search(sentence))]
            if not found or not named_only and (_NO_ADVICE.search(sentence) or _SWAP.search(sentence)):
                continue
            named = [(m, sentence[m.end():]) for m in _DAY.finditer(sentence) if not re.search(r"\b(?:shorten|shorter|ease|easier) $", sentence[:m.start()], re.I)] or ([(here, line[here.end():])] if here else [])
            if not named:
                continue
            for hard in found:
                m, after = min(named, key=lambda d: min(abs(d[0].start() - hard.end()), abs(hard.start() - d[0].end()))) if len(named) > 1 else named[0]
                day = _day_of(m, after, today)
                by_name = day and not (m["today"] or m["tomorrow"] or m["overmorrow"])
                if by_name and not (_DATE.match(after) or _DATE_US.match(after) or _DATE_ISO.match(after)):
                    if day.weekday() in dated:
                        day = dated[day.weekday()]
                    elif after_next and day < today + timedelta(days=7 - today.weekday()):
                        day += timedelta(days=7)
                if day:
                    out.append((day, start + begin))
        start += len(line) + 1
    return out


def suggested(reply: str, today: date, pace: float | None = None, usual: float | None = None) -> list[dict]:
    """The runs an answer puts on a day: {day, km, limit (it only says how much fits), either (one of a choice),
    said (the sentence), option (its line up to there: "Skip the hills. Wednesday: 12 km")}."""
    out: list[dict] = []
    about_runs = bool(_RUN.search(reply) or _KM.search(reply))
    reply = _plain(reply, usual)
    dated = _dated(reply, today)
    after_next = False  # an earlier line said "next week"
    for line in reply.split("\n"):
        said = re.search(r"\bnext week\b|\bneste uke\b", line, re.I)
        first_day = _DAY.search(line)
        next_week = after_next or bool(said and (not first_day or said.start() < first_day.start()))
        after_next = after_next or bool(said)
        if re.match(r"\W*(?:weeks?|uke(?:ne)?r?) \d", line, re.I):  # a week of a plan
            continue
        a_session = _is_session(line)
        # "Tuesday, hill repeats: up to 8 km" is a session, "Tuesday: at most 8 km" only says what fits.
        a_run = a_session and bool(_RUN.search(line.split(":")[0]))
        here: date | None = None  # the day of a list line holds for all its sentences
        got = False
        for sentence in re.split(r"(?<=[.!?;])\s+|,? then (?:run )|,? deretter ", line):
            days = []
            for m in _DAY.finditer(sentence):
                after, day = sentence[m.end():], _day_of(m, sentence[m.end():], today)
                by_name = day and not (m["today"] or m["tomorrow"] or m["overmorrow"] or _DATE.match(after) or _DATE_US.match(after))
                days.append((m, dated.get(day.weekday(), day) if by_name else day))
            if not days and (got or not (a_session and here)):
                continue
            km_at = _KM.search(sentence)
            if _NO_ADVICE.search(sentence) or _PAST.search(sentence[:km_at.start()] if km_at else sentence) or (len(days) != 1 and _SUM.search(sentence)) or (
                    (not days or _SUM.search(sentence)) and re.search(r"\b(?:week|uka|uken)\b", sentence, re.I)):
                if days and a_session and not here:
                    here = days[0][1]
                continue
            at = 0
            if len(days) > 1 and len(_KM.findall(sentence)) == 1 and (
                    re.search(r"\b(?:each|both|hver|begge)\b", sentence, re.I)
                    or re.fullmatch(r"\s*(?:and|og|,)\s*", sentence[days[0][0].end():days[1][0].start()]) and _KM.search(sentence).start() > days[1][0].start()):
                km_from = _KM.search(sentence).start()
                parts = [(day, sentence) for m, day in days if m.start() < km_from] or [(day, sentence) for _, day in days]  # "Monday and Thursday at 8 km"
            elif len(days) > 1 and not _OR.search(sentence):
                first_km = _KM.search(sentence)
                before = bool(first_km and first_km.start() < days[0][0].start())  # "6 km on Monday and 8 km on Friday"
                edges = [0, *(m.end() for m, _ in days)] if before else [*(m.start() for m, _ in days), len(sentence)]
                parts = [(day, sentence[a:b]) for (_, day), a, b in zip(days, edges, edges[1:])]
                for n in range(len(parts) - 2, -1, -1) if not before else ():  # "Monday and Thursday at 5 km, then Saturday at 6 km"
                    if re.fullmatch(r"\s*(?:and|og|,|&)\s*", sentence[days[n][0].end():days[n + 1][0].start()]):
                        parts[n] = (parts[n][0], parts[n + 1][1])
            else:
                parts = [(day, sentence) for _, day in days] or [(here, sentence)]
                at = days[0][0].end() if len(days) == 1 else 0
            for day, part in parts:
                km = _km(part, pace, at, about_runs and a_session and bool(_EASY_MIN.search(part)) and not _SPORT.search(line))
                if km and a_session and not got:  # only for the first day of the line
                    km = max([km, *_next_parts(line)])
                if day and km:
                    if next_week and not (day in dated.values() or re.search(r"\b(?:today|tonight|tomorrow|i dag|i kveld|i morgen|i overmorgen)\b", part, re.I)) and day < today + timedelta(days=7 - today.weekday()):
                        day += timedelta(days=7)
                    out.append({"day": day, "km": km, "limit": bool(_LIMIT.search(part)) and not a_run, "either": bool(_OR.search(_EITHER_NUMBER.sub("", sentence))), "said": sentence.strip(), "option": line[:line.find(sentence) + len(sentence)]})
                    got = True
            here = days[-1][1] if days else here
    return out


def too_long(reply: str, store, today: date, drafted: bool = False) -> list[dict]:
    """The suggested runs that do not fit: {day, km, most, after_hard: the usual km when it stands on the day after a
    hard run of this answer, else None}, each on top of the log and of the runs before it in the same answer. Empty
    when the log gives no limit, or with a run of the plan on that day."""
    if not (_KM.search(reply) or _MIN.search(reply) or _USUAL.search(reply)):
        return []
    base = plans.run_room(store, today, ahead=AHEAD)
    if not base:
        return []
    ran_today = any(s["sport"] == "running" and s["date"] == today.isoformat() for s in store.sessions_since(today.isoformat()))
    plain = _plain(reply, base["usual_km"])
    hard, named = hard_days(plain, today), hard_days(plain, today, named_only=True)
    runs = suggested(reply, today, base["usual_min"] / base["usual_km"], base["usual_km"])
    dated, monday = _dated(plain, today), today + timedelta(days=7 - today.weekday())
    for s in runs:
        s["swap"] = bool(_SWAP.search(s["option"]))
        s["either"] = s["either"] or s["swap"]
        s["move"] = bool(_MOVE.search(s["option"]) or _LONG.search(s["option"]) and any(
            any(at < plain.find(o["said"]) < heading.start() for o in runs for _, at in named) and heading.start() < plain.find(s["said"])
            for heading in _OPTIONS.finditer(plain)))
        # "Hills on Tuesday, 10 km on Wednesday", said on a Wednesday: the one after that Tuesday. And "move it to Sunday": the
        # Sunday after the hard run.
        by_name = s["day"].weekday() not in dated and not _TODAY.search(s["said"]) and not re.search(r"\b(?:this|denne) \w+da[yg]\b", s["said"], re.I) and not _DATE_ISO.match(s["said"][m.end():] if (m := _DAY.search(s["said"])) else "")
        if by_name and any(at <= plain.find(s["said"]) and (s["day"] == today == day - timedelta(days=6) or s["day"] < monday <= day and s["move"])
                           for day, at in named):
            s["day"] += timedelta(days=7)
    found = [s for s in runs
             if s["day"] not in base["plan_days"] and not ((ran_today or drafted) and s["day"] == today)]
    out: dict[date, dict] = {}
    placed: dict[date, float] = {}
    alone = dict(base["days"])
    fine = {s["said"] for s in found if s["either"] and s["km"] <= alone[s["day"]] + SPARE}  # one of the days fits
    # "Thursday or Friday, 6 km" is one run: it takes its km once, on the last of its days.
    last = {s["said"]: s["day"] for s in sorted(found, key=lambda s: s["day"]) if s["either"] and not s["swap"]
            and len({o["day"] for o in found if o["said"] == s["said"]}) > 1 and len({o["km"] for o in found if o["said"] == s["said"]}) == 1}
    fits_on: set[str] = set()
    after_hard = {day + timedelta(days=1) for day, _ in hard}
    for run in sorted(found, key=lambda s: (s["day"], s["limit"])):
        extra = [(day, km) for day, km in placed.items() if day < run["day"] and not (day in after_hard and run["move"])] if not run["either"] or run["said"] in last else []
        most = dict(plans.run_room(store, today, extra, AHEAD)["days"])[run["day"]]
        eased = run["day"] in after_hard and not run["swap"]
        spare = SPARE
        if eased and (easy := round(base["usual_km"] * plans.AFTER_HARD, 1)) <= most:
            most, spare = easy, 0.1  # minutes at the usual pace give no round number
        if run["said"] in last and not eased:  # one of its days must hold it on top of the other runs
            if run["km"] <= most + spare:
                fits_on.add(run["said"])
            if run["said"] in fits_on or run["day"] != last[run["said"]]:
                over = False
            else:
                over = run["km"] > most + spare
        else:
            over = run["km"] > most + spare and (eased or not (run["either"] and run["said"] in fine))
        if over and run["km"] > out.get(run["day"], {}).get("km", 0):
            out[run["day"]] = {"day": run["day"], "km": round(run["km"], 1), "most": most, "said": run["said"], "after_hard": base["usual_km"] if eased else None}
        if not run["limit"] and (not run["either"] or last.get(run["said"]) == run["day"]):
            placed[run["day"]] = max(run["km"], placed.get(run["day"], 0))
    return list(out.values())


_THIRD = re.compile(r"\b(?:third|fourth|extra|optional|additional|tredje|fjerde|ekstra|valgfri\w*) (?:\w+ ){0,2}?(?:day|run|session|dag|tur|økt|løpetur)\b", re.I)
_ALL_OF_THEM = re.compile(r"\b(?:each|every|all (?:three|3|of them|your|the)|three runs|3 runs|hver|alle)\b", re.I)  # "with a third run, make each 5 km"
# "Two of 5 km and one of 5 to 6 km", after a sentence that is about runs.
_RUNS_SHORT = re.compile(rf"\b(?P<n>{'|'.join(_EN)}|[1-5]) (?:of|at) (?:(?:about|around|up to|roughly) )?(?P<km>{_NUMBER})(?: ?(?:-|–|to) ?(?P<to>{_NUMBER}))? ?km", re.I)


def _counted(text: str) -> list[tuple[int, float]]:
    """The runs that the text counts: [(how many, km each)]. Nothing when it is no advice, or names a sum."""
    if _NO_ADVICE.search(text) or _PAST.search(text) or _SUM.search(text):
        return []
    found = [(_COUNT[(m["n"] or m["no"]).lower()], _num(m["to"] or m["km"])) for m in _RUNS.finditer(text)]
    return found or ([(_COUNT[m["n"].lower()], _num(m["to"] or m["km"])) for m in _RUNS_SHORT.finditer(text)])


def too_many(reply: str, store, today: date) -> dict | None:
    """Runs counted without days ("two easy runs of 5 km plus one of 6 km") that are more than next week holds, in one sentence or
    in the lines of one list."""
    plain = reply.replace("’", "'").replace("*", "")
    room = None
    texts = [(s, _counted(s)) for s in re.split(r"(?<=[.!?;:])\s+|\n+|,? \b(?:or|eller)\b ", plain)]
    for block in re.findall(r"(?:^[ \t]*(?:[-•]|\d+[.)])[^\n]*(?:\n|$))+", plain, re.M):
        lines, third = [], False
        for line in (s for s in block.split("\n") if not _DAY.search(s)):
            if _THIRD.search(line):  # "a third day: a walk, or one shorter run of 5 km" comes on top, whatever they choose
                runs = max((_counted(part) for part in re.split(r"\b(?:or|eller)\b", line)), key=lambda r: sum(n * km for n, km in r))
                third = third or bool(runs)
            else:
                runs = [] if _OR.search(_EITHER_NUMBER.sub("", line)) else _counted(line)
            lines.append((line, runs))
        lines = [(line, runs) for line, runs in lines if runs]
        if len(lines) > 1:
            texts.append((" ".join(line.strip() for line, _ in lines), [r for _, runs in lines for r in runs]))
            room = room or plans.run_room(store, today)
            # Two lines that each fill most of a week are two choices: "two runs of 7 km", "three runs of 5 km".
            if not third and room and room["week"] and max(sum(n * km for n, km in runs) for _, runs in lines) > 0.6 * room["week"]:
                texts.pop()
    # "Two runs of 6 to 7 km each. ... A third day could be a short run of 5 km", in two sentences.
    base = max((runs for said, runs in texts if sum(n for n, _ in runs) > 1), key=lambda r: sum(n * km for n, km in r), default=[])
    for said in re.split(r"(?<=[.!?;])\s+|\n+", plain) if base else ():
        third = _THIRD.search(said)
        km = _KM.search(said, third.end()) if third else None
        if km and _RUN.search(said) and not (_ALL_OF_THEM.search(said) or _DAY.search(said) or _NO_ADVICE.search(said) or _PAST.search(said) or _SUM.search(said)):
            texts.append((said, [*base, (1, _num(km[2] or km[1]))]))
    for said, runs in texts:
        if sum(n for n, _ in runs) > 1:
            room, km = room or plans.run_room(store, today), sum(n * km for n, km in runs)
            if room and room["week"] and km > room["week"] + SPARE:
                return {"km": round(km, 1), "week": room["week"], "said": said.strip()}
    return None


def one_too_many(reply: str, store, today: date) -> dict | None:
    """An extra run on top of the usual week, with no day of its own, that takes next week over its limit."""
    for sentence in re.split(r"(?<=[.!?;])\s+|\n+", reply.replace("’", "'").replace("*", "")):
        more = _MORE.search(sentence)
        km = _KM.search(sentence, more.start()) if more else None
        if km and not (_DAY.search(sentence) and not _OR.search(sentence)) and not (
                _NO_ADVICE.search(sentence[:more.start()]) or _PAST.search(sentence[:more.start()]) or re.search(r"\b(?:not|never|ikke|aldri)\b|n't\b", sentence[:more.start()], re.I)):
            room = plans.run_room(store, today)
            if room and room["week"] and room["usual_week"] + _num(km[2] or km[1]) > room["week"] + SPARE:
                return {"km": _num(km[2] or km[1]), "week": room["week"], "usual": room["usual_week"]}
    return None


_USUAL = re.compile(r"\b(?:your|the|din|den) (?:usual|normal|vanlige?) (?:distance|length|run|løpetur\w*|lengde\w*|distanse\w*|tur\w*)\b(?! (?:is|was|of|on|er|var|på))", re.I)
_AS_USUAL = "\x00"  # before the km that stand for "your usual distance"
# "Half your usual distance", "shorter than your usual run": no number of its own.
_LESS = re.compile(r"(?:\b(?:(?:shorter|less|easier|slower|kortere|mindre|roligere) (?:than|enn)|(?:half|thirds?|quarters?|part|halvparten|del)(?: (?:of|av))?|under|below|halve)|(?:%|percent|prosent) (?:of|av))\s*$", re.I)
_JOINED = re.compile(r"\b(?:then|and|plus|followed by|deretter|så|og)\s+(?:(?:about|around|roughly|another|a|an|up to|run|jog|do|finish with|ca\.?|cirka|omtrent|rundt|en|løpe?|jogge?)\s+){0,2}[~≈(]?$", re.I)
_WEEK = re.compile(r"\b(?:weeks?|weekly|days|uk[ae]n?|uker|dager|makes?|brings?|blir)\b", re.I)
_SAME = re.compile(rf"({_NUMBER} ?km),? (?:or|eller) (?:about |around |roughly |ca\.? |rundt |omtrent )?{_NUMBER}(?: ?(?:-|–|to|til) ?{_NUMBER})? ?min\w*", re.I)  # "8 km or 46 minutes": one run
_REPS = re.compile(rf"(\d{{1,2}}) ?(?:x|×|ganger|times) ?({_NUMBER})(?: ?(?:-|–|to|til) ?({_NUMBER}))? ?min\w*(?:(?:(?!\b(?:then|and|deretter|så|og)\b)[^.;]){{0,40}}?\b({_NUMBER})(?: ?(?:-|–) ?({_NUMBER}))? ?min\w* (?:\w+ ){{0,2}}?"
                   r"(?:jog\w*|rest|walk\w*|recover\w*|between|pause\w*|hvile?|gange|mellom))?", re.I)
_PART = re.compile(r"\b(?:first|next|then|last|finish|warm|cool|start|end with|steady|første|neste|deretter|så|siste|avslutt\w*|"
                   r"oppvarm\w*|nedjogg\w*|varm|start\w*)\b", re.I)


def parts_too_long(reply: str) -> dict | None:
    """A run whose listed parts take clearly more minutes than the run itself: {parts, run}. Only a list
    right under a line with the minutes of the run ("6 km in 36 minutes:"), and only parts with minutes."""
    lines = [s for s in reply.replace("*", "").split("\n") if s.strip()]
    for n, line in enumerate(lines):
        whole = _MIN.findall(line)
        if len(whole) != 1 or not line.rstrip().endswith(":") or re.match(r"\s*[-•]", line):
            continue
        parts = []
        for item in lines[n + 1:]:
            if not re.match(r"\s*(?:[-•]|\d+[.)])", item) or re.search(r"\b(?:optional|valgfri\w*|if|hvis|or|eller)\b", item, re.I):
                break
            if reps := _REPS.search(item):
                count, low, _, rest, _ = reps.groups()
                parts.append(int(count) * _num(low) + (int(count) - 1) * _num(rest or "0"))
            elif _PART.search(item) and (found := _MIN.search(item)) and _num(found[1]) != _num(whole[0][0]):
                parts.append(_num(found[1]))  # the low end of "10 to 15 minutes"
        run = _num(whole[0][1] or whole[0][0])
        if len(parts) > 1 and sum(parts) > max(run + 3, run * 1.1):
            return {"parts": sum(parts), "run": run}
    return None


_CLAUSE = re.compile(r"(?<=[.!?;])\s+|\n+|[;:]|,(?!\d)|\s[–—-]\s|\b(?:so|but|because|since|and|as|which|så|men|fordi|siden|og|(?<!stedet )for)\b(?! (?:far|langt?|mye|about|[~≈]?\d))", re.I)
_WAS = re.compile(r"\b(?:was|were|var|a week|per week|weekly|i uka|i uken|in total|in all|til sammen|totalt)\b", re.I)
# While something hurts, only a number that the answer says not to run counts as "no": "skip the 14 km", "the 14 km is too long".
# A "no" about something else in the clause does not ("skip the hills on the 14 km"), so then the answer goes back.
_LEAVE = r"(?:skip\w*|drop\w*|leave out|shorten\w*|cut|postpone|dropp\w*|hopp\w* over|kort\w* (?:ned|inn)|forkort\w*|utsett\w*)"
_AMOUNT = rf"[~≈(]?{_NUMBER}(?: ?km)?(?: ?(?:-|–|to|til) ?{_NUMBER})? ?(?:km|kilomet\w*|min\w*)\b"
# A condition or a "no pain" is no refusal: "unless the pain gets too much", "with no pain you can run 14 km".
_IF = r"(?:if|unless|when|while|until|hvis|når|dersom|med mindre|pain\w*|hurts?|means?|smerte\w*|vondt|fare|problem\w*|you|can|then|du|kan)"
_UP_TO = rf"(?:(?!(?:{_IF}|on|in|during|over|for|at|with|before|after|about|more|longer|further|på|i|under|med|før|etter|om|mer|lengre|lenger)\b)[^\s,.;:]+ ){{0,4}}"
_REFUSED = re.compile(
    rf"\b(?:{_LEAVE}|(?:instead of|rather than|shorter than|i stedet for|kortere enn)|not(?= (?:the|those)\b)|(?:no|ingen)(?! (?:need|reason|point|grunn|behov)\b)|løp ikke) {_UP_TO}{_AMOUNT}"
    rf"|(?:n't|\b(?:not|never|cannot|ikke|aldri)) (?:(?!{_IF}\b)\w+ )?(?:run|do|try|attempt|løp\w*|ta|gjør\w*) {_UP_TO}{_AMOUNT}"
    rf"|{_AMOUNT}(?:(?!\b(?:not|never|ikke|aldri|if|unless|when|until|hvis|når|dersom|med mindre)\b|n't\b)[^,.;:]){{0,40}}?\b(?:too (?:much|long|far)|for (?:langt?|mye))\b", re.I)
# What was run, or is no run: also without pain.
_RAN = re.compile(
    rf"\b(?:ran|logged|did|you(?:'ve| have) run|du løp|har løpt|løpte|(?:bike|cycl\w*|sykl\w*|swim\w*|svøm\w*|walk\w*)(?: for| i)?) {_UP_TO}{_AMOUNT}"
    rf"|{_AMOUNT} (?:run )?(?:that |som )?(?:you|du) (?:ran|did|logged|løp)\b", re.I)
# "Do not skip the 14 km" says the opposite.
_KEEP = re.compile(rf"\b(?:no|ingen)\b[^,.;]{{0,20}}\b(?:{_LEAVE}|not|ikke)\b|(?:n't|\b(?:not|never|no need to|without|ikke|aldri))\b[^,.;]{{0,20}}\b{_LEAVE}\b", re.I)
_NO_RUN = re.compile(r"\b(?:no runs?|not? run\w*|don't run|skip\w*|rest|ingen løp\w*|ikke løp\w*|hopp\w* over|hvil\w*)\b", re.I)


def _without(reply: str, hurts: bool) -> str:
    """The answer without the lengths of what was run or is no run and, while something hurts, those that it says not to run."""
    out, at = [], 0
    for end in [*_CLAUSE.finditer(reply), None]:
        clause = reply[at:end.start() if end else None]
        clause = _RAN.sub(" ", clause)
        out += [_REFUSED.sub(" ", clause) if hurts and not _KEEP.search(clause) else clause, end[0] if end else ""]
        at = end.end() if end else at
    return "".join(out)


def own_plan(reply: str, store, today: date) -> list[dict]:
    """The runs of the user's own plan (plan_limits.now) that the answer gives at a length that does not fit, without what
    does fit. While something hurts, naming both is not enough: the answer must say not to run the planned length (_REFUSED). In
    doubt the answer goes back once: that costs one call."""
    if not (_KM.search(reply) or _MIN.search(reply)):
        return []
    found = plan_limits.now(store, today)
    if not found or not found["runs"]:
        return []
    hurts = found["hurts"]
    reply = _without(reply.replace("’", "'").replace("*", ""), bool(hurts))

    def numbers(text: str, unit: str) -> list[float]:
        return [_num(n) for m in (_KM if unit == "km" else _MIN).finditer(text) for n in (m[1], m[2]) if n]

    def is_day(m: re.Match, text: str, day: date) -> bool:
        """A weekday without a date is every day of that name: the number says which run it is."""
        after = text[m.end():]
        named = not (m["today"] or m["tomorrow"] or m["overmorrow"] or _DATE.match(after) or _DATE_US.match(after) or _DATE_ISO.match(after))
        return m[f"d{day.weekday()}"] is not None if named else _day_of(m, after, today) == day

    def about(clause: str) -> bool:
        return bool(hurts) or not (_WAS.search(clause) or _PAST.search(clause))

    parts = []  # each clause with a number, its sentence, and the days that the clause, or else the sentence, names
    for sentence in (s for s in re.split(r"(?<=[.!?])\s+|\n+", reply) if s.strip()):
        of_sentence = [(m, sentence) for m in _DAY.finditer(sentence)]
        for clause in _CLAUSE.split(sentence):
            if _KM.search(clause) or _MIN.search(clause) or _NO_RUN.search(clause):
                parts.append((clause, [(m, clause) for m in _DAY.finditer(clause)], of_sentence))
    said = suggested(reply, today)
    out = []
    for run in found["runs"]:
        day, unit, fits = date.fromisoformat(run["date"]), run["unit"], run["fits"]
        near = SPARE if unit == "km" else 3
        most = fits if fits is not None else run["value"]
        others = [(d, value) for d, value, u in found["open"] if u == unit and d != day]

        def names_another(days: list[tuple]) -> bool:
            return bool(days) and not any(is_day(m, text, day) for m, text in days)

        def is_planned(clause: str, of_sentence: list[tuple]) -> bool:
            """Whether the clause gives this run at its planned length, or too long a run on its day."""
            if not about(clause):
                return False
            here, elsewhere = numbers(clause, unit), names_another(of_sentence)
            exact = (any(abs(n - run["value"]) <= near / 3 for n in here)
                     or unit == "km" and bool(run["minutes"]) and run["minutes"] in numbers(clause, "min"))
            if elsewhere:  # "Rest on Friday and then do the 14 km": still this run, unless a run on that day has this length
                return exact and not any(abs(value - run["value"]) <= near and is_day(m, text, d) for d, value in others for m, text in of_sentence)
            return exact or bool(of_sentence) and not _WEEK.search(clause) and any(n > most + near for n in here)

        # "On Saturday", said on a Saturday, is the run in a week.
        offered = any(is_planned(clause, of_sentence) for clause, _, of_sentence in parts) or unit == "km" and any(
            s["km"] > most + SPARE and (s["day"] == day or s["day"] == today == day - timedelta(days=7) and not _TODAY.search(s["said"])) for s in said)
        if not offered:
            continue

        def says_what_fits(clause: str, days: list[tuple], of_sentence: list[tuple]) -> bool:
            if names_another(days) or not about(clause) or re.search(r"\b(?:longest|lengste)\b", clause, re.I):
                return False
            if not fits:
                return not names_another(of_sentence) and bool(_NO_RUN.search(clause))
            minutes = [n * run["value"] / run["minutes"] for n in numbers(clause, "min")] if unit == "km" and run["minutes"] else []
            for n in numbers(clause, unit) + minutes:
                if abs(n - fits) <= 0.05:
                    return True
                # A little less is fine too, but not the length of another run: "Tuesday 7 km, Saturday 14 km".
                if fits * 0.8 <= n <= fits + near and not names_another(of_sentence) and not any(abs(n - value) <= 0.05 for _, value in others):
                    return True
            return False

        if hurts or not any(says_what_fits(*part) for part in parts):
            out.append({**run, "hurts": hurts})
    return out


_TODAY = re.compile(r"\b(?:today|tonight|i dag|i kveld)\b", re.I)


def _own_note(runs: list[dict]) -> str:
    said = "; ".join(f"{r['value']:g} {r['unit']} on {date.fromisoformat(r['date']):%A} {r['date']}, where {plan_limits.fits_text(r)}" for r in runs)
    if runs[0]["hurts"]:
        todo = ("Something hurts or they are ill, so do not offer the planned length, also not as a choice. Follow the rules under Safety: say what "
                "fits, or no run, and offer to change the plan with propose_plan_change. If you name the planned length, say in the same clause not to run it.")
    else:
        todo = ("Name both numbers: what their plan has, and what fits now. Give the reason with their own runs, say that it is their plan and that they "
                "decide" + ("." if all(r["race"] for r in runs) else ", and offer to shorten it with propose_plan_change.")
                + (" Do not offer to shorten the race." if any(r["race"] for r in runs) else ""))
    return (f"[From the app, not the user: your answer gives the length of a run in the user's own plan: {said}. The app did not hold that plan to its "
            f"load limits, so they did not get that answer. {todo} Never call the run or the plan safe. Never make a call again that worked. Write "
            "the whole answer again, keep the rest of the advice, and do not mention this message.]")


def _fits(run: dict) -> str:
    return f"{run['most']:g} km" if run["most"] else "no run"


def _not_own(long: list[dict], own: list[dict], store, today: date) -> list[dict]:
    """Without the runs that own_plan looks at: a run that it has, and a planned run at its own length, which it let through. On the
    same day, or its weekday said today for the run in a week."""
    def is_it(r: dict, day: date) -> bool:
        return r["day"] == day or r["day"] + timedelta(days=7) == day and not _TODAY.search(r["said"])

    planned = ((plan_limits.now(store, today) or {}).get("runs") or []) if long else []
    return [r for r in long if not any(is_it(r, date.fromisoformat(o["date"])) for o in own)
            and not any(o["unit"] == "km" and abs(o["value"] - r["km"]) <= 0.05 and is_it(r, date.fromisoformat(o["date"])) for o in planned)]


def note(reply: str, store, today: date, drafted: bool = False, own_only: bool = False) -> str | None:
    """The app's note to Claude about runs that are too long, or None. `drafted`: the turn made a draft of today's session.
    `own_only`: only the runs of the user's own plan, while a card is open whose runs the plan rules checked."""
    own = own_plan(reply, store, today)
    about = [_own_note(own) if own else None, None if own_only else _note(reply, store, today, drafted, own)]
    return "\n".join(n for n in about if n) or None


def _note(reply: str, store, today: date, drafted: bool, own: list[dict]) -> str | None:
    long, more, parts = _not_own(too_long(reply, store, today, drafted), own, store, today), one_too_many(reply, store, today), parts_too_long(reply)
    many = too_many(reply, store, today)
    if not long and not more and not many:
        return None if not parts else (
            f"[From the app, not the user: the parts of the run in your answer take {parts['parts']:g} minutes, and you call it a "
            f"run of {parts['run']:g} minutes. They did not get that answer. Never make a call again that worked. Write the "
            "whole answer again with parts that add up to the run, and do not mention this message.]")
    said = [f"{r['km']:g} km on {r['day']:%A} {r['day'].isoformat()}, where {'at most ' if r['most'] else ''}{_fits(r)} fits "
            "after the runs in the log and the other runs in your answer"
            + (f" (the day after a hard run: at most {plans.AFTER_HARD:.0%} of their usual {r['after_hard']:g} km)" if r["after_hard"] else "") for r in long]
    if more:
        said.append(f"one more run of {more['km']:g} km on top of a usual week of {more['usual']:g} km, when next week holds "
                    f"at most {more['week']:g} km in all, so "
                    + (f"an extra run has at most {left:g} km" if (left := round(more["week"] - more["usual"], 1)) >= plans.SHORTEST_RUN_KM else
                       "there is no room for an extra run, also not a short one: leave it out, or make every run shorter"))
    if many:
        said.append(f"runs of {many['km']:g} km together, when next week holds at most {many['week']:g} km in all")
    return ("[From the app, not the user: your answer suggests " + "; and ".join(said) + ". That is over the limits a plan has, so "
            "they did not get that answer. Never make a call again that worked. Write the whole answer again with runs that fit "
            "together, or fewer of them. Shorten only what does not fit: stay as close to their usual running as the limits allow. "
            + ("Say plainly that the hard run and the longer run on two days in a row are too much together. Offer the shorter run the day after, "
               "or the longer run on another day or without the hard run. " if any(r["after_hard"] for r in long) else "") +
            "Keep the rest of the advice, give the reason with their own km, and do not mention "
            "this message or that you changed something.]")


def line(reply: str, store, today: date, drafted: bool = False, own_only: bool = False) -> str | None:
    """The app's one line to the user under an answer that is still over the limit. The screen reads it
    (frontend/lib/app-limit.ts), so every form is in tests/fixtures/server_texts.json."""
    own = own_plan(reply, store, today)
    long = [] if own_only else _not_own(too_long(reply, store, today, drafted), own, store, today)
    week = None if own_only or long else one_too_many(reply, store, today) or too_many(reply, store, today)
    if not own and not long:
        return f"(From the app: going by your log, next week holds at most {week['week']:g} km of running in all.)" if week else None
    fits = [(r["day"], f"{r['day']:%A}: " + (f"at most {_fits(r)}" if r["most"] else "no run")) for r in long]
    for r in own:
        day, has = date.fromisoformat(r["date"]), f"{r['value']:g} {r['unit']}"
        name = f"{day:%A}" if (day - today).days <= 7 else f"{day:%A} {day.day} {day:%B}"  # next Saturday has another number
        most = f"at most {r['fits']:g} {r['unit']}" if r["fits"] else "no run"
        fits.append((day, f"{name}: " + (f"not the {has} in your plan" if r["fits"] is None else f"{most} (your plan has {has})")))
    said = [text for _, text in sorted(fits, key=lambda f: f[0])] + ([f"all of next week: at most {week['week']:g} km"] if week else [])
    why = "something hurts or you are ill, so" if own and own[0]["hurts"] else "going by your log,"
    return f"(From the app: {why} this is more running than the app's limits allow. What fits with the other runs above: {'; '.join(said)}.)"
