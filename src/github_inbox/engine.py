"""Keeps the inbox and GitHub in step. One thread syncs and sends changes; a few more fetch thread details."""

import itertools
import queue
import threading
import time
import traceback

from . import sync
from .feed import DAYS, Builder, bare, item_id, now, shift
from .github import GitHubError, find_token

UNDO = 8  # seconds a click waits before it is sent to GitHub, so that Undo works
FULL = 300  # seconds between full syncs when nothing seems to change
STALE = 300  # seconds before opening a thread fetches its details again
MUTE_CHECK = 12 * 3600  # seconds between checks of a thread's subscription
RESERVE = 300  # requests per hour left for everything else on this login
WORKERS = 4
STATE_KEYS = {"d": str, "r": str, "s": str, "sa": str, "x": str, "n": int}


class Engine:
    def __init__(self, gh, store):
        self.gh, self.store = gh, store
        self.cv = threading.Condition(threading.RLock())
        saved = store.all("item")
        self.items = {i: d["item"] for i, d in saved.items()}
        self.notes = {i: d["note"] for i, d in saved.items()}
        self.built = {i: d["built"] for i, d in saved.items()}  # i: [notification time it was built for, when]
        self.state, self.base = store.all("state"), store.all("base")
        config = store.all("config")
        self.rules = config.get("rules") or {"def": {}, "repos": {}}
        self.layout = config.get("layout") or {}
        self.pics, self.me = config.get("pics") or {}, config.get("me")
        self.last_sync, self.warn = config.get("synced") or "", ""
        self.look_back = DAYS  # longer for one sync after an import, to find threads snoozed long ago
        self.syncing, self.stopping, self.sync_asked = False, False, False
        self.start = self.version = int(time.time() * 1000)
        self.changed = {}  # document: version it last changed at
        self.due = {}  # thread: when to send its changes
        self.jobs, self.queued, self.order = queue.PriorityQueue(), {}, itertools.count()

    # ---- what the page sees ----

    def touch(self, *docs):
        with self.cv:
            self.version += 1
            for doc in docs:
                self.changed[doc] = self.version
            self.cv.notify_all()

    def view(self, since=0, wait=0):
        """What changed after a version, waiting for something to change if nothing has. Everything, for an unknown version."""
        with self.cv:
            if self.start <= since <= self.version:
                self.cv.wait_for(lambda: self.version > since or self.stopping, wait)
                ids = [d for d, v in self.changed.items() if v > since]
                items, states, full = {i for k, i in ids if k == "item"}, {i for k, i in ids if k == "state"}, False
            else:
                items, states, full = self.items, self.state, True
            repos = sorted({it["r"] for it in self.items.values()}, key=str.lower)
            return {
                "v": self.version, "full": full,
                "items": [self.items[i] for i in items if i in self.items], "gone": [] if full else [i for i in items if i not in self.items],
                "threads": {i: self.state.get(i, {}) for i in states},
                "rules": self.rules, "layout": self.layout, "pics": self.pics,
                "meta": {"me": (self.me or {}).get("login", ""), "at": self.last_sync, "syncing": self.syncing, "loading": len(self.queued), "warn": self.warn, "repos": repos},
            }

    # ---- what the page does ----

    def act(self, changes):
        with self.cv:
            for i, patch in changes.items():
                if i not in self.items or not all(type(v) is STATE_KEYS.get(k) for k, v in patch.items()):
                    raise ValueError("unknown thread or field")
            docs = []
            for i, patch in changes.items():
                self.state[i] = {**self.state.get(i, {}), **patch}
                docs.append(("state", i, self.state[i]))
                if i in self.base:
                    if patch.get("d") or patch.get("r"):
                        self.base[i]["seen"] = max((e["at"] for e in self.items[i]["ev"]), default="")
                    self.base[i].pop("skip", None)
                    docs.append(("base", i, self.base[i]))
                self.due[i] = time.time() + UNDO
            self.store.write(*docs)
            self.touch(*[("state", i) for i in changes])

    def set_rules(self, patch):
        with self.cv:
            for scope, levels in [("", patch.get("def", {})), *patch.get("repos", {}).items()]:
                if not all(isinstance(k, str) and v in ("", "all", "inv", "mine", "off") for k, v in levels.items()):
                    raise ValueError("unknown rule")
                own = self.rules["repos"].setdefault(scope, {}) if scope else self.rules["def"]
                own.update(levels)
            self.store.write(("config", "rules", self.rules))
            self.touch()

    def set_layout(self, patch):
        with self.cv:
            self.layout.update({k: float(v) for k, v in patch.items() if k in ("nav", "pane")})
            self.store.write(("config", "layout", self.layout))
            self.touch()

    def sync_now(self):
        with self.cv:
            self.sync_asked = True
            self.cv.notify_all()

    def opened(self, i):
        """Fetch the details again when a thread is opened and they may be out of date."""
        with self.cv:
            if i in self.items and time.time() - self.built.get(i, ["", 0])[1] > STALE:
                self.enqueue(i, first=True)

    # ---- running ----

    def run(self):
        for target in [self.loop, *[self.work] * WORKERS]:
            threading.Thread(target=target, daemon=True).start()

    def stop(self):
        with self.cv:
            self.stopping = True
            self.cv.notify_all()
        self.send(everything=True)

    def loop(self):
        last_full = next_poll = 0
        while not self.stopping:
            try:
                self.send()
                t = time.time()
                asked, self.sync_asked = self.sync_asked, False
                if asked or t - last_full > FULL or (t > next_poll and self.gh.changed()):
                    last_full = time.time()  # also after a failure, so that an outage is not met with a flood
                    self.sync()
                if t > next_poll:
                    next_poll = time.time() + self.gh.poll_every
            except GitHubError as e:
                next_poll = time.time() + self.gh.poll_every
                self.problem(e)
            except Exception:
                traceback.print_exc()
                next_poll = time.time() + self.gh.poll_every
                self.report("Something went wrong while syncing. The terminal has the details. Trying again in a minute.")
            with self.cv:
                soonest = min([next_poll, *self.due.values()])
                self.cv.wait_for(lambda: self.stopping or self.sync_asked or (self.due and min(self.due.values()) < soonest), max(0.2, soonest - time.time()))

    def report(self, text):
        with self.cv:
            if text != self.warn:
                self.warn = text
                self.touch()

    def problem(self, e):
        if e.status == 401:
            if (token := find_token()) and token != self.gh.token:
                self.gh.token = token  # signed in again since the app started
                return self.sync_now()
            return self.report("GitHub no longer accepts this login. Run “gh auth login” in a terminal, then sync again.")
        self.report(str(e))

    # ---- GitHub to here ----

    def sync(self):
        with self.cv:
            self.syncing = True
            self.touch()
        try:
            if not self.me:
                self.me = self.gh.me()
                self.store.write(("config", "me", self.me))
            since = shift(now(), days=-DAYS)
            notes = self.gh.notifications(shift(now(), days=-self.look_back))
            with self.cv:
                notes = [n for n in notes if n["updated_at"] >= since or self.held(item_id(n))]
            self.fold(notes, since)
            self.look_back = DAYS
            self.check_mutes()
            with self.cv:
                self.last_sync, self.warn = now(), ""
                self.store.write(("config", "synced", self.last_sync))
        finally:
            with self.cv:
                self.syncing = False
                self.touch()

    def held(self, i):
        """Snoozed, or back from a snooze and not yet dealt with."""
        s = self.state.get(i, {})
        return bool(s.get("s")) and not (s.get("d") or "") > (s.get("sa") or "")

    def fold(self, notes, since):
        with self.cv:
            docs, touched, here = [], [], set()
            for full in notes:
                i = item_id(full)
                here.add(i)
                note = {k: full[k] for k in ("id", "updated_at", "reason", "unread", "done", "last_read_at") if k in full}
                note.update(subject={k: full["subject"].get(k) for k in ("type", "title", "url")}, repository={"full_name": full["repository"]["full_name"]})
                old = self.notes.get(i)
                state, self.base[i] = sync.merge(self.state.get(i, {}), self.base.get(i), note)
                fresh = not old or old["updated_at"] != note["updated_at"]
                self.notes[i] = note
                # details that never arrived are replaced too: the title and reason may be new
                if i not in self.items or (fresh and self.items[i].get("raw")):
                    self.items[i] = {**bare(note), "raw": 1}
                    touched.append(("item", i))
                if not note["done"] and self.built.get(i, [""])[0] != note["updated_at"]:
                    self.enqueue(i)
                if not fresh or note["done"]:
                    state = sync.settle(state, self.base[i], self.items[i])
                if state != self.state.get(i, {}):
                    self.state[i] = state
                    docs.append(("state", i, state))
                    touched.append(("state", i))
                docs.append(("base", i, self.base[i]))
                if fresh or note != old:
                    docs.append(self.item_doc(i))
                if sync.wanted(state, self.base[i]):
                    self.due.setdefault(i, 0)
            for i in [i for i in self.items if i not in here]:
                if not self.held(i) and self.notes[i]["updated_at"] < since:
                    for d in (self.items, self.notes, self.built, self.base, self.due):
                        d.pop(i, None)
                    docs += [("item", i, None), ("base", i, None)]
                    touched.append(("item", i))
            old = shift(since, days=-45)
            for i in [i for i, s in self.state.items() if i not in self.items and max([s.get(k) or "" for k in "drsx"]) < old]:
                del self.state[i]
                docs.append(("state", i, None))
            self.store.write(*docs)
            self.touch(*touched)

    def check_mutes(self):
        with self.cv:
            old = time.time() - MUTE_CHECK
            ids = [i for i, b in self.base.items() if b.get("subat", 0) < old and (not b["done"] or self.state.get(i, {}).get("x"))]
            ids = sorted(ids, key=lambda i: self.base[i]["updated"], reverse=True)[:40]
        for i in ids:
            try:
                off = self.gh.muted(self.base[i]["id"])
            except GitHubError as e:
                if e.temporary: raise
                off = None
            with self.cv:
                if i in self.base:
                    self.state[i], self.base[i] = sync.merge_muted(self.state.get(i, {}), self.base[i], off, now())
                    self.store.write(("state", i, self.state[i]), ("base", i, self.base[i]))
                    self.touch(("state", i))
                    if sync.wanted(self.state[i], self.base[i]): self.due.setdefault(i, 0)

    # ---- here to GitHub ----

    def send(self, everything=False):
        with self.cv:
            ready = [i for i, t in self.due.items() if everything or t <= time.time()]
        for i in ready:
            with self.cv:
                self.due.pop(i, None)
                if i not in self.base: continue
                ops, tid = sync.wanted(self.state.get(i, {}), self.base[i]), self.base[i]["id"]
            for op in ops:
                try:
                    if op in ("done", "read"):
                        if self.gh.thread(tid)["updated_at"] > self.base[i]["updated"]:
                            self.sync_now()  # there is activity that has not been shown here: don't bury it
                            continue
                        (self.gh.mark_done if op == "done" else self.gh.mark_read)(tid)
                        result = {"unread": False, **({"done": True} if op == "done" else {})}
                    else:
                        self.gh.mute(tid, op == "mute")
                        result = {"off": op == "mute"}
                except GitHubError as e:
                    if e.temporary:
                        with self.cv: self.due.setdefault(i, time.time() + 60)
                        raise
                    self.report(f"GitHub refused a change to “{self.items[i]['t'][:60]}”. It was kept here only.")
                    result = {"skip": [*self.base[i].get("skip", []), op]}
                with self.cv:
                    self.base[i].update(result, pushed=time.time())
                    self.store.write(("base", i, self.base[i]))

    # ---- details ----

    def enqueue(self, i, first=False):
        rank = (0 if first else 1, -time.time() if first else next(self.order))
        if i not in self.queued or first:
            self.queued[i] = rank
            self.jobs.put((rank, i))

    def work(self):
        while not self.stopping:
            rank, i = self.jobs.get()
            with self.cv:
                if self.queued.get(i) != rank: continue
                if i not in self.notes:
                    del self.queued[i]
                    continue
                note, held = self.notes[i], self.state.get(i, {}).get("sa")
            item = None
            try:
                if rank[0] and self.gh.remaining is not None and self.gh.remaining < RESERVE:
                    raise GitHubError(429, "Most of GitHub’s hourly request limit is used, so some details will load later.")
                builder = Builder(self.gh, self.me)
                item = builder.build(note, held and shift(held, days=-DAYS))
            except GitHubError as e:
                self.problem(e)  # the next sync tries again
            except Exception:
                traceback.print_exc()
                item = bare(note)
            with self.cv:
                if self.queued.get(i) == rank: del self.queued[i]
                if not item or i not in self.items:
                    self.touch()
                    continue
                self.items[i], self.built[i] = item, [note["updated_at"], time.time()]
                self.state[i] = sync.settle(self.state.get(i, {}), self.base[i], item)
                docs = [self.item_doc(i), ("state", i, self.state[i])]
                pics = {k: v for k, v in builder.avatars.items() if self.pics.get(k) != v}
                if pics:
                    self.pics.update(pics)
                    docs.append(("config", "pics", self.pics))
                self.store.write(*docs)
                self.touch(("item", i), ("state", i))

    def item_doc(self, i):
        return "item", i, {"item": self.items[i], "note": self.notes[i], "built": self.built.get(i, ["", 0])}
