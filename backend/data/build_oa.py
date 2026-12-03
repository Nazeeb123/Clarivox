"""Builds backend/data/oa_questions.json: 300 aptitude and 300 reasoning questions.

Every question is generated with random numbers and its answer is computed by this
script, so the answers are correct by construction.

Run once from the backend folder:
    .venv\\Scripts\\python.exe data\\build_oa.py
"""
import json
import math
import random
from fractions import Fraction
from pathlib import Path

OUT = Path(__file__).resolve().parent / "oa_questions.json"
rng = random.Random(2026)

APT_TESTS = ["TCS NQT", "Infosys", "Wipro", "Cognizant", "Accenture"]
REA_TESTS = ["TCS NQT", "Cognizant", "Accenture", "Capgemini", "Wipro"]
NAMES = ["Ravi", "Anil", "Priya", "Meena", "Kiran", "Suresh", "Divya", "Arjun", "Lakshmi", "Vikram",
         "Sneha", "Rahul", "Asha", "Naveen", "Kavya", "Manoj", "Pooja", "Harish", "Ananya", "Deepak"]
WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]


def fmt(x) -> str:
    x = Fraction(x)
    if x.denominator == 1:
        return str(x.numerator)
    return f"{x.numerator}/{x.denominator}"


def mc(correct, unit=""):
    """Four numeric options: the correct value and three distinct distractors."""
    c = Fraction(correct)
    step = max(Fraction(1), abs(c) / 6)
    pool = []
    for k in (1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 8, -8):
        v = c + step * k
        if fmt(v) != fmt(c) and all(fmt(v) != fmt(p) for p in pool):
            pool.append(v)
    options = [c] + rng.sample(pool, 3)
    rng.shuffle(options)
    return [fmt(o) + unit for o in options], options.index(c)


def mc_words(correct, pool):
    """Four word options: the correct word and three other words from the pool."""
    options = [correct] + rng.sample([w for w in pool if w != correct], 3)
    rng.shuffle(options)
    return options, options.index(correct)


def q(topic, tests, question, options, answer, explanation):
    return {"topic": topic, "tests": tests, "question": question,
            "options": options, "answer": answer, "explanation": explanation}


# ---------------- Aptitude ----------------

def t_successive_change():
    x = rng.choice(range(5, 51, 5))
    y = rng.choice(range(5, 41, 5))
    final = Fraction((100 + x) * (100 - y), 100)
    net = final - 100
    opts, idx = mc(net, "%")
    return q("Percentages", APT_TESTS,
             f"A value is increased by {x}% and then decreased by {y}%. What is the net percentage change?",
             opts, idx,
             f"Start with 100. After +{x}% it is {100 + x}. After -{y}%, it is {100 + x} × (1 − {y}/100) = {fmt(final)}. "
             f"Net change = {fmt(final)} − 100 = {fmt(net)}%.")


def t_profit():
    cp = rng.choice(range(200, 2001, 100))
    p = rng.choice([10, 20, 25, 30, 40, 50])
    sp = Fraction(cp * (100 + p), 100)
    opts, idx = mc(sp)
    return q("Profit and loss", APT_TESTS,
             f"An article costs ₹{cp} and is sold at a profit of {p}%. What is the selling price in rupees?",
             opts, idx,
             f"Selling price = CP × (100 + profit%) / 100 = {cp} × {100 + p} / 100 = {fmt(sp)}.")


def t_simple_interest():
    p = rng.choice(range(1000, 20001, 1000))
    r = rng.choice([4, 5, 6, 8, 10, 12])
    t = rng.choice([2, 3, 4, 5])
    si = Fraction(p * r * t, 100)
    opts, idx = mc(si)
    return q("Simple and compound interest", APT_TESTS,
             f"What is the simple interest on ₹{p} at {r}% per annum for {t} years?",
             opts, idx,
             f"SI = P × R × T / 100 = {p} × {r} × {t} / 100 = {fmt(si)}.")


def t_compound():
    p = rng.choice(range(1000, 20001, 1000))
    r = rng.choice([10, 20])
    n = rng.choice([2, 3])
    ci = Fraction(p) * Fraction(100 + r, 100) ** n - p
    opts, idx = mc(ci)
    return q("Simple and compound interest", APT_TESTS,
             f"What is the compound interest on ₹{p} at {r}% per annum for {n} years, compounded yearly?",
             opts, idx,
             f"Amount = P × (1 + R/100)^n = {p} × ({100 + r}/100)^{n}. Compound interest = Amount − P = {fmt(ci)}.")


def t_time_work():
    a, b = rng.sample([6, 8, 10, 12, 15, 20, 24, 30], 2)
    days = Fraction(a * b, a + b)
    opts, idx = mc(days, " days")
    return q("Time and work", APT_TESTS,
             f"A can finish a work in {a} days and B can finish it in {b} days. In how many days can they finish it together?",
             opts, idx,
             f"A's one-day work = 1/{a}, B's = 1/{b}. Together = (1/{a} + 1/{b}) = {a + b}/{a * b}, "
             f"so the days = {a * b}/{a + b} = {fmt(days)}.")


def t_speed():
    d = rng.choice(range(60, 601, 30))
    s = rng.choice([30, 40, 45, 50, 60, 72, 80, 90])
    t = Fraction(d, s)
    opts, idx = mc(t, " hours")
    return q("Speed, distance and time", APT_TESTS,
             f"A car travels {d} km at a speed of {s} km/h. How many hours does it take?",
             opts, idx,
             f"Time = Distance / Speed = {d} / {s} = {fmt(t)} hours.")


def t_average():
    n = rng.choice([4, 5, 6, 8])
    avg = rng.choice(range(20, 61))
    m = rng.choice(range(10, 101))
    total_known = avg * n - m
    opts, idx = mc(m)
    return q("Averages", APT_TESTS,
             f"The average of {n} numbers is {avg}. If {n - 1} of them add up to {total_known}, what is the remaining number?",
             opts, idx,
             f"Total of all {n} numbers = {avg} × {n} = {avg * n}. Remaining number = {avg * n} − {total_known} = {m}.")


def t_ratio():
    total = rng.choice(range(120, 961, 60))
    a, b = rng.choice([(2, 3), (3, 5), (4, 7), (5, 7), (1, 4), (2, 5), (3, 7)])
    larger = Fraction(total * max(a, b), a + b)
    opts, idx = mc(larger, " rupees")
    return q("Ratio and proportion", APT_TESTS,
             f"₹{total} is divided between two people in the ratio {a}:{b}. How much does the person with the larger share get?",
             opts, idx,
             f"Total parts = {a} + {b} = {a + b}. Value of one part = {total} / {a + b}. "
             f"Larger share = {max(a, b)} × {total} / {a + b} = {fmt(larger)}.")


def t_lcm():
    g = rng.choice([2, 3, 4, 5, 6, 7])
    x, y = rng.choice([(2, 3), (3, 4), (4, 5), (5, 6), (3, 5), (2, 7), (5, 8)])
    a, b = g * x, g * y
    lcm = math.lcm(a, b)
    opts, idx = mc(lcm)
    return q("HCF and LCM", APT_TESTS,
             f"What is the LCM of {a} and {b}?",
             opts, idx,
             f"HCF of {a} and {b} is {g}. LCM = ({a} × {b}) / HCF = {a * b} / {g} = {lcm}.")


def t_train():
    l1 = rng.choice(range(100, 301, 50))
    l2 = rng.choice(range(100, 401, 50))
    speed = rng.choice([36, 45, 54, 72, 90])
    t = Fraction(l1 + l2) / Fraction(speed * 5, 18)
    opts, idx = mc(t, " seconds")
    return q("Trains", APT_TESTS,
             f"A train {l1} m long crosses a platform {l2} m long at {speed} km/h. How many seconds does it take?",
             opts, idx,
             f"Distance = {l1} + {l2} = {l1 + l2} m. Speed = {speed} × 5/18 = {fmt(Fraction(speed * 5, 18))} m/s. "
             f"Time = {l1 + l2} / {fmt(Fraction(speed * 5, 18))} = {fmt(t)} seconds.")


def t_probability():
    r = rng.choice(range(3, 11))
    bl = rng.choice(range(2, 9))
    n = r + bl
    prob = Fraction(r * (r - 1), n * (n - 1))
    opts, idx = mc(prob)
    return q("Probability", APT_TESTS,
             f"A bag has {r} red and {bl} blue balls. Two balls are drawn at random without replacement. What is the probability that both are red?",
             opts, idx,
             f"Ways to pick 2 red = C({r},2) = {r * (r - 1) // 2}. Total ways = C({n},2) = {n * (n - 1) // 2}. "
             f"Probability = {fmt(prob)}.")


def t_combinations():
    n = rng.choice(range(5, 16))
    k = rng.choice([2, 3, 4])
    val = math.comb(n, k)
    opts, idx = mc(val)
    return q("Permutations and combinations", APT_TESTS,
             f"In how many ways can a team of {k} members be chosen from {n} people?",
             opts, idx,
             f"This is C({n}, {k}) = {n}! / ({k}! × {n - k}!) = {val}.")


def t_boats():
    w = rng.choice([2, 3, 4, 5])
    b = rng.choice(range(w + 4, 20))
    d = rng.choice(range(20, 121, 10))
    t = Fraction(d, b + w)
    opts, idx = mc(t, " hours")
    return q("Boats and streams", APT_TESTS,
             f"A boat moves at {b} km/h in still water and the stream flows at {w} km/h. How many hours does it take to travel {d} km downstream?",
             opts, idx,
             f"Downstream speed = {b} + {w} = {b + w} km/h. Time = {d} / {b + w} = {fmt(t)} hours.")


def t_mixture():
    v = rng.choice(range(20, 101, 10))
    m, w = rng.choice([(2, 1), (3, 1), (3, 2), (4, 1), (5, 3)])
    milk = Fraction(v * m, m + w)
    opts, idx = mc(milk, " litres")
    return q("Mixtures and alligations", APT_TESTS,
             f"A {v}-litre mixture of milk and water is in the ratio {m}:{w}. How many litres is the milk?",
             opts, idx,
             f"Total parts = {m} + {w} = {m + w}. Milk = {m} / {m + w} × {v} = {fmt(milk)} litres.")


def t_ages():
    s = rng.choice(range(30, 101, 5))
    r = rng.choice([2, 3, 4])
    b = Fraction(s, r + 1)
    opts, idx = mc(b, " years")
    return q("Ages", APT_TESTS,
             f"The sum of the ages of A and B is {s} years. A is {r} times as old as B. How old is B?",
             opts, idx,
             f"Let B = x, so A = {r}x. Then {r}x + x = {s}, so x = {s} / {r + 1} = {fmt(b)} years.")


def t_remainder():
    a = rng.choice(range(2, 20))
    e = rng.choice(range(10, 101, 7))
    m = rng.choice([5, 7, 9, 11, 13])
    rem = pow(a, e, m)
    opts, idx = mc(rem)
    return q("Number system", APT_TESTS,
             f"What is the remainder when {a}^{e} is divided by {m}?",
             opts, idx,
             f"Use modular arithmetic: {a}^{e} mod {m} = {rem}.")


# ---------------- Reasoning ----------------

def r_arithmetic():
    a = rng.choice(range(1, 30))
    d = rng.choice(range(2, 13))
    seq = [a + i * d for i in range(5)]
    nxt = a + 5 * d
    opts, idx = mc(nxt)
    return q("Number series", REA_TESTS,
             f"Find the next number in the series: {', '.join(map(str, seq))}, ?",
             opts, idx,
             f"Each term increases by {d}. Next term = {seq[-1]} + {d} = {nxt}.")


def r_geometric():
    a = rng.choice(range(1, 6))
    r = rng.choice([2, 3])
    seq = [a * r ** i for i in range(5)]
    nxt = a * r ** 5
    opts, idx = mc(nxt)
    return q("Number series", REA_TESTS,
             f"Find the next number in the series: {', '.join(map(str, seq))}, ?",
             opts, idx,
             f"Each term is multiplied by {r}. Next term = {seq[-1]} × {r} = {nxt}.")


def r_powers():
    c = rng.choice(range(-5, 11))
    p, label = rng.choice([(2, "squares"), (3, "cubes")])
    seq = [n ** p + c for n in range(1, 6)]
    nxt = 6 ** p + c
    sign = "+" if c >= 0 else "-"
    opts, idx = mc(nxt)
    return q("Number series", REA_TESTS,
             f"Find the next number in the series: {', '.join(map(str, seq))}, ?",
             opts, idx,
             f"Each term is n^{p} {sign} {abs(c)} for n = 1, 2, 3, ... ({label} with an offset). Next term = 6^{p} {sign} {abs(c)} = {nxt}.")


def r_alternating():
    a = rng.choice(range(1, 31))
    p = rng.choice(range(3, 10))
    qq = rng.choice(range(1, p))
    seq = [a]
    for i in range(4):
        seq.append(seq[-1] + p if i % 2 == 0 else seq[-1] - qq)
    nxt = seq[-1] + p
    opts, idx = mc(nxt)
    return q("Number series", REA_TESTS,
             f"Find the next number in the series: {', '.join(map(str, seq))}, ?",
             opts, idx,
             f"The series alternates: add {p}, subtract {qq}, add {p}, and so on. Next term = {seq[-1]} + {p} = {nxt}.")


def r_coding():
    k = rng.choice([1, 2, 3, 4, 5])
    letters = "abcdefghijklmnopqrstuvwxyz"

    def shift(word):
        return "".join(letters[(letters.index(ch) + k) % 26] for ch in word)

    w1, w2 = rng.sample(["cat", "dog", "bird", "fish", "lamp", "tree", "book", "ship", "moon", "rain"], 2)
    code1 = shift(w1)
    code2 = shift(w2)
    pool = [shift(w) for w in ["cat", "dog", "bird", "fish", "lamp", "tree", "book", "ship", "moon", "rain"]]
    opts, idx = mc_words(code2, pool)
    return q("Coding and decoding", REA_TESTS,
             f"If {w1} is coded as {code1}, how is {w2} coded? (Each letter is shifted forward by the same amount.)",
             opts, idx,
             f"Each letter moves {k} place(s) forward in the alphabet. {w2} → {code2}.")


def r_direction():
    k = rng.choice([1, 2, 3])
    a, b, c = (x * k for x in rng.choice([(3, 4, 5), (5, 12, 13), (8, 15, 17)]))
    opts, idx = mc(c, " m")
    return q("Direction sense", REA_TESTS,
             f"A person walks {a} m north, then turns right and walks {b} m. How far is the person from the starting point?",
             opts, idx,
             f"After going north then east, the two legs form a right angle. Distance = √({a}² + {b}²) = √{a * a + b * b} = {c} m.")


def r_blood():
    A, B, C = rng.sample(NAMES, 3)
    kind = rng.choice(["uncle", "grandchild", "sister-in-law"])
    if kind == "uncle":
        question = f"{A} is the son of {B}. {B} is the brother of {C}. How is {C} related to {A}?"
        explanation = f"{B} is {A}'s father, and {C} is {B}'s brother, so {C} is {A}'s uncle."
        correct, pool = "uncle", ["uncle", "cousin", "nephew", "grandfather", "brother"]
    elif kind == "grandchild":
        question = f"{A} is the mother of {B}. {B} is the father of {C}. How is {C} related to {A}?"
        explanation = f"{C} is the child of {B}, and {B} is the child of {A}, so {C} is {A}'s grandchild."
        correct, pool = "grandchild", ["grandchild", "daughter", "sister", "niece", "mother"]
    else:
        question = f"{A} is the husband of {B}. {B} is the sister of {C}. How is {C} related to {A}?"
        explanation = f"{C} is the sister of {B}, who is {A}'s wife. So {C} is {A}'s sister-in-law."
        correct, pool = "sister-in-law", ["sister-in-law", "aunt", "sister", "mother-in-law", "cousin"]
    opts, idx = mc_words(correct, pool)
    return q("Blood relations", REA_TESTS, question, opts, idx, explanation)


def r_rank():
    n = rng.choice(range(15, 61))
    p = rng.choice(range(2, n - 1))
    name = rng.choice(NAMES)
    rank = n - p + 1
    opts, idx = mc(rank)
    return q("Ranking and order", REA_TESTS,
             f"In a row of {n} students, {name} is {p}th from the left. What is {name}'s position from the right?",
             opts, idx,
             f"Position from the right = total − position from left + 1 = {n} − {p} + 1 = {rank}.")


def r_odd():
    squares = rng.sample([4, 9, 16, 25, 36, 49, 64, 81, 100, 121, 144], 3)
    odd = rng.choice([8, 10, 15, 18, 20, 24, 27, 32, 40, 50, 60])
    opts = squares + [odd]
    rng.shuffle(opts)
    return q("Odd one out", REA_TESTS,
             "Which number does not belong with the others?",
             [str(o) for o in opts], opts.index(odd),
             f"{', '.join(str(s) for s in squares)} are perfect squares. {odd} is not a perfect square.")


def r_clock():
    h = rng.choice(range(1, 13))
    m = rng.choice([0, 10, 20, 30, 40, 50])
    angle = abs(30 * h - Fraction(11, 2) * m)
    smaller = min(angle, 360 - angle)
    opts, idx = mc(smaller, "°")
    return q("Clocks", REA_TESTS,
             f"What is the smaller angle between the hour and minute hands of a clock at {h}:{m:02d}?",
             opts, idx,
             f"Hour hand moves 30° per hour and the minute hand 6° per minute. Angle = |30 × {h} − 5.5 × {m}| = "
             f"{fmt(abs(30 * h - Fraction(11, 2) * m))}°. Smaller angle = {fmt(smaller)}°.")


def r_calendar():
    d0 = rng.choice(range(7))
    n = rng.choice(range(3, 60))
    target = (d0 + n) % 7
    opts, idx = mc_words(WEEKDAYS[target], WEEKDAYS)
    return q("Calendar", REA_TESTS,
             f"If today is {WEEKDAYS[d0]}, what day will it be after {n} days?",
             opts, idx,
             f"{n} mod 7 = {n % 7}. {WEEKDAYS[d0]} + {n % 7} days = {WEEKDAYS[target]}.")


def r_letters():
    s = rng.choice(range(0, 15))
    k = rng.choice([2, 3])
    alphabet = [chr(65 + i) for i in range(26)]
    seq = [alphabet[(s + i * k) % 26] for i in range(5)]
    nxt = alphabet[(s + 5 * k) % 26]
    opts, idx = mc_words(nxt, alphabet)
    return q("Letter series", REA_TESTS,
             f"Find the next letter in the series: {', '.join(seq)}, ?",
             opts, idx,
             f"Each letter moves {k} places forward in the alphabet. Next letter = {nxt}.")


APTITUDE = [t_successive_change, t_profit, t_simple_interest, t_compound, t_time_work, t_speed,
            t_average, t_ratio, t_lcm, t_train, t_probability, t_combinations, t_boats,
            t_mixture, t_ages, t_remainder]
REASONING = [r_arithmetic, r_geometric, r_powers, r_alternating, r_coding, r_direction,
             r_blood, r_rank, r_odd, r_clock, r_calendar, r_letters]


def build(section, builders, prefix, target):
    seen, items = set(), []
    tries = 0
    while len(items) < target:
        tries += 1
        if tries > 200000:
            raise RuntimeError(f"Could not make {target} unique {section} questions")
        item = rng.choice(builders)()
        key = item["question"] + "|" + "|".join(item["options"])
        if key in seen:
            continue
        seen.add(key)
        items.append({"id": f"{prefix}-{len(items) + 1:03d}", "section": section, **item})
    return items


def check(items):
    for it in items:
        assert len(it["options"]) == 4, it["id"]
        assert len(set(it["options"])) == 4, it["id"]
        assert 0 <= it["answer"] < 4, it["id"]


if __name__ == "__main__":
    apt = build("aptitude", APTITUDE, "apt", 300)
    rea = build("reasoning", REASONING, "rea", 300)
    check(apt)
    check(rea)
    OUT.write_text(json.dumps(apt + rea, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Wrote {len(apt)} aptitude and {len(rea)} reasoning questions to {OUT}")