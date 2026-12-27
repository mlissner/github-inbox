"""Three-way merge between the inbox's state and GitHub's. Pure functions, no network.

state  what the person did here: d done at, r read at, s snoozed until, sa snoozed at, x unsubscribed at, n kept unread
base   what GitHub was last known to say: id, updated, unread, done, off (muted; None if unknown), pushed (time of my last write),
       seen (latest activity on screen when Done or Read was last clicked here)

Where GitHub differs from the base, the change was made there and is applied here. Where the state differs from the base,
the change was made here and is sent there.
"""

import time

SETTLE = 120  # seconds during which GitHub's lists may not show my own write yet


def merge(state, base, note):
    """Fold a notification from GitHub into (state, base)."""
    s, new = dict(state), {
        "id": note["id"], "updated": note["updated_at"], "unread": note["unread"], "done": note["done"],
        "read": note.get("last_read_at"), "off": (base or {}).get("off"), "subat": 0, "seen": (base or {}).get("seen", ""),
    }
    if base and base["updated"] == new["updated"]:
        new.update({k: base[k] for k in ("pushed", "skip", "subat") if k in base})
        if time.time() - new.get("pushed", 0) < SETTLE:
            return s, {**new, "unread": base["unread"], "done": base["done"]}
    elif base and new["updated"] > base["updated"] and not new["done"]:
        # activity that had not been shown here when Done or Read was clicked must not be buried by that click
        cut = max(base["updated"], base.get("seen", ""))
        if (s.get("d") or "") >= new["updated"]: s["d"] = min(s["d"], cut)
        if new["unread"] and (s.get("r") or "") >= new["updated"]: s["r"] = min(s["r"], cut)
        base = None
    if new["done"] and not (base and base["done"]):
        s.update(d=max(s.get("d") or "", new["updated"]), n=0)
    elif base and base["done"] and not new["done"]:
        s["d"] = ""
    if not new["unread"] and (not base or base["unread"]):
        s.update(r=max(s.get("r") or "", new["read"] or new["updated"]), n=0 if base else s.get("n", 0))
    elif base and new["unread"] and not base["unread"]:
        s.update(r="", n=1)
    return s, new


def settle(state, base, item):
    """Once GitHub calls a thread done or read, that covers all activity it has not sent a notification for."""
    s, top = dict(state), max((e["at"] for e in item["ev"]), default="")
    if base["done"]: s["d"] = max(s.get("d") or "", top)
    if not base["unread"] and not s.get("n"): s["r"] = max(s.get("r") or "", top)
    return s


def merge_muted(state, base, off, at):
    """Fold in what GitHub says about the thread's subscription."""
    s, b = dict(state), {**base, "subat": time.time()}
    if off is None and base.get("off") is False: off = True  # it had a subscription, and now has none
    if off is None or time.time() - base.get("pushed", 0) < SETTLE or off == base.get("off"):
        return s, b
    if off and not s.get("x"): s["x"] = at
    elif not off and base.get("off") and s.get("x"): s["x"] = ""
    b["off"] = off
    return s, b


def wanted(state, base):
    """The calls that would bring GitHub in line with what the person did here."""
    s, ops, skip = state, [], base.get("skip", [])
    done, back = s.get("d") or "", s.get("sa") or ""
    if done >= base["updated"] and not base["done"] and done > back: ops.append("done")
    elif (s.get("r") or "") >= base["updated"] and base["unread"] and not base["done"] and not s.get("n"): ops.append("read")
    if s.get("x") and not base.get("off"): ops.append("mute")
    elif not s.get("x") and base.get("off"): ops.append("unmute")
    return [o for o in ops if o not in skip]
