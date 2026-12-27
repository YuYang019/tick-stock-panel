"""Dated industry moves. Only price evidence, independent of trade permissions."""

from collections import defaultdict

import numpy as np


def _members(pool, axis, close, t):
    groups = defaultdict(list)
    for code, name in pool.select("symbol", "l3_name").iter_rows():
        if name:
            groups[name].append(axis[code])
    block = close[t - 13 : t + 1]
    known = (np.isfinite(block) & (block > 0)).all(0)
    for name, ids in groups.items():
        valid = [k for k in ids if known[k]]
        if len(valid) >= 5 and len(valid) * 5 >= len(ids) * 4:
            yield name, valid


def _observation(days, close, t, ids, benchmark, rank, gain):
    """Never replace a missing constituent with a new name after the signal."""
    path = []
    start = close[t, ids]
    base = close[t - 1, ids]
    state = "new"
    lost = False
    for i in range(t + 1, len(days)):
        prices = close[i, ids]
        valid = np.isfinite(prices) & (prices > 0)
        row = dict(
            day=days[i],
            valid=int(valid.sum()),
            held=None,
            above_base=None,
            gain=None,
            base_gain=None,
            benchmark=benchmark(i, t),
        )
        if not valid.all():
            state = "incomplete"
        else:
            gain_since = float(np.median(prices / start - 1))
            base_gain = float(np.median(prices / base - 1))
            row.update(
                held=int((prices >= start).sum()),
                above_base=int((prices >= base).sum()),
                gain=gain_since,
                base_gain=base_gain,
            )
            if state != "incomplete":
                if gain_since < 0:
                    lost = True
                    state = "lost" if base_gain < 0 else "partial"
                else:
                    state = "recovered" if lost else "held"
        path.append(row)
    return dict(
        day=days[t],
        gain=gain,
        rank=rank,
        up=int((start > base).sum()),
        size=len(ids),
        age=len(path),
        state=state,
        follow=path,
    )


def cohort(close, members, day, age):
    """Hold the original constituent list fixed; never replace missing quotes."""
    prices = close[:, members]
    base, last = prices[-1 - age], prices[-1]
    valid = np.isfinite(base) & (base > 0) & np.isfinite(last) & (last > 0)
    ma = prices[-10:].mean(0)
    ma_valid = valid & np.isfinite(ma) & (ma > 0)
    enough = valid.sum() >= max(5, len(members) * 0.8)
    return dict(
        day=day,
        age=age,
        size=len(members),
        valid=int(valid.sum()),
        held=int((last[valid] >= base[valid]).sum()),
        gain=float(np.median(last[valid] / base[valid] - 1)) if enough else None,
        ma=int((last[ma_valid] > ma[ma_valid]).sum()),
        ma_valid=int(ma_valid.sum()),
    )


def enrich(rows, weeks, pools, axis, close, market):
    """Rank each observation in its own universe. Need eight weeks for a 4+4 scan."""
    if len(weeks) < 14:
        return []
    days = [w[-1][0].isoformat() for w in weeks]
    quotes = dict(market.get("weekly") or [])

    def bench(i, j):
        a, b = quotes.get(days[i]), quotes.get(days[j])
        if a and b and a > 0 and b > 0 and np.isfinite(a + b):
            return float(a / b - 1)
        return None

    end = len(days) - 1
    codes = {i: s for s, i in axis.items()}
    ranks, starts, latest = {}, {}, {}
    cohorts = defaultdict(list)
    prior, old = {}, {}
    for t in range(max(13, len(days) - min(8, len(pools))), len(days)):
        groups = dict(_members(pools[t - len(days)], axis, close, t))
        week = {
            name: float(np.median(close[t, ids] / close[t - 1, ids] - 1))
            for name, ids in groups.items()
        }
        order = sorted(groups, key=lambda name: (-week[name], name))
        ranks[t] = {name: j for j, name in enumerate(order, 1)}
        idx = bench(t, t - 1)
        if t == end:
            latest = groups
        elif end - t <= 4:
            for name, ids in groups.items():
                snap = cohort(close, ids, days[t], end - t)
                snap["week_rank"] = ranks[t][name]
                cohorts[name].append(snap)
        if t == end - 4:
            for name, ids in groups.items():
                gains = close[t, ids] / close[t - 13, ids] - 1
                winner = min(range(len(ids)), key=lambda i: (-gains[i], codes[ids[i]]))
                old[name] = (float(np.median(gains)), codes[ids[winner]])
            prior = {
                name: i
                for i, name in enumerate(sorted(old, key=lambda n: (-old[n][0], n)), 1)
            }
        if idx is not None and len(order) >= 10:
            starts[t] = {
                name: (groups[name], week[name])
                for name in order[: len(order) // 10]
                if week[name] > max(0, idx)
            }

    events = {}
    for t in range(end - 3, end + 1):
        for name, (members, first) in starts.get(t, {}).items():
            if all(
                k in starts and name in ranks[k] and name not in starts[k]
                for k in range(t - 4, t)
            ):
                events[name] = _observation(
                    days, close, t, members, bench, ranks[t][name], first
                )
    idx4, prev4 = bench(end, end - 4), bench(end - 4, end - 8)
    for r in rows:
        name = r["name"]
        r["event"] = events.pop(name, None)
        ids = latest.get(name)
        if not ids:
            continue
        prices = close[-14:, ids]
        prev = float(np.median(prices[-5] / prices[-9] - 1))
        moves = np.median(prices[-4:] / prices[-5:-1] - 1, axis=1)
        excess = []
        for t, v in enumerate(moves, end - 3):
            x = bench(t, t - 1)
            excess.append(float(v - x) if x is not None else None)
        run = (
            sum(x > 0 for x in excess if x is not None) if None not in excess else None
        )
        top = set(r["leaders"][:1])
        last = None
        old_rank = None
        if end - 4 in ranks:
            old_rank = prior.get(name)
            if old_rank:
                last = old[name][1]
                if last not in {codes[i] for i in ids}:
                    last = None
        second = last if last and last not in top else r["leaders"][1]
        top.add(second)
        weak = min(
            (i for i in ids if codes[i] not in top),
            key=lambda i: (close[-1, i] / close[-5, i], codes[i]),
        )
        valid_week = end in starts
        new_known = all(
            t in starts and name in ranks[t] for t in range(end - 4, end + 1)
        )
        rising = bool(
            run is not None
            and run >= 3
            and prev4 is not None
            and idx4 is not None
            and prev <= prev4
            and r["gain4"] > max(0, idx4)
            and r["advancing"] * 5 >= r["peers"] * 3
        )
        falling = bool(
            old_rank
            and old_rank * 5 <= len(prior)
            and idx4 is not None
            and r["gain4"] < min(0, idx4)
            and r["advancing"] * 2 < r["peers"]
        )
        r.update(
            cohorts=cohorts[name],
            gain1=float(moves[-1]),
            prev4=prev,
            week_rank=ranks[end][name],
            weekly_up=int((prices[-1] > prices[-2]).sum()),
            week_total=len(latest),
            old_rank=old_rank,
            old_total=len(prior) if end - 4 in ranks else None,
            previous_leader=last,
            comparison=[r["leaders"][0], second, codes[weak]],
            weekly_strong=name in starts[end] if valid_week else None,
            fresh_known=new_known,
            excess=excess,
            run=run,
            rising=rising,
            falling=falling,
            benchmark4=idx4,
            benchmark_prev4=prev4,
            ma=int((prices[-1] > prices[-10:].mean(0)).sum()),
            prev_ma=int((prices[-5] > prices[-14:-4].mean(0)).sum()),
        )
    # An industry that lost its current coverage can still have a live observation.
    return [dict(name=name, event=event) for name, event in events.items()]
