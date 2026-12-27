"""Turns a GitHub notification into an inbox item: who did what, with the comments that caused it.

An item is a plain dict with short keys, because the page receives hundreds at once:
  i id, r repository, n number, k kind (issue, pr, ci, gh), t title, url, st state, a author, c created, u updated,
  b description, rel my relations to it, lm my last action, lb labels, as assignees, ev events (oldest first)
An event: k kind, w who, at, x text, u url, b by a bot, m mentions me, tm mentions a team, il code comments, old context only
"""

import re
from datetime import datetime, timedelta, timezone

from .github import GitHubError, web_url

DAYS = 14
BOTS = {"claassistant", "codecov-commenter", "sentry-io", "coderabbitai", "copilot", "freelawbot"}
FAILED = ("failure", "timed_out", "startup_failure")
REASON = {"mention": "mention", "review_requested": "review_requested", "assign": "assigned", "team_mention": "team_mention", "security_alert": "security"}
REL = {"author": "author", "assign": "assignee", "review_requested": "reviewer", "comment": "commented", "mention": "mentioned"}


def stamp(t):
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def now():
    return stamp(datetime.now(timezone.utc))


def shift(at, **delta):
    return stamp(datetime.fromisoformat(at.replace("Z", "+00:00")) + timedelta(**delta))


def item_id(note):
    """owner__repo__12 for issues and pull requests; other kinds have no number and go by their notification."""
    tail = (note["subject"].get("url") or "").rsplit("/", 1)[-1]
    numbered = note["subject"]["type"] in ("Issue", "PullRequest") and tail.isdigit()
    return re.sub(r"[^\w-]", "_", note["repository"]["full_name"].replace("/", "__")) + "__" + (tail if numbered else "gh" + note["id"])


def login(u):
    return (u or {}).get("login") or "ghost"


def is_bot(u):
    return (u or {}).get("type") == "Bot" or login(u).endswith("[bot]") or login(u).lower() in BOTS


def clean(s, cap):
    s = re.sub(r"<!--.*?-->", "", s or "", flags=re.S)
    s = re.sub(r"\n{3,}", "\n\n", s.replace("\r", "")).strip()
    return s if len(s) <= cap else s[:cap].rstrip() + " …"


def bare(note):
    """All that the notification itself says. Shown until the details arrive, or when they can't be read."""
    reason, at = note["reason"], note["updated_at"]
    tail = (note["subject"].get("url") or "").rsplit("/", 1)[-1]
    numbered = note["subject"]["type"] in ("Issue", "PullRequest") and tail.isdigit()
    k = REASON.get(reason, "other")
    event = {"k": k, "w": "Someone" if k in ("mention", "review_requested", "assigned", "team_mention") else "GitHub", "at": at}
    if k == "team_mention":
        event["tm"] = "team"
    return {
        "i": item_id(note), "r": note["repository"]["full_name"], "n": int(tail) if numbered else 0, "k": "gh",
        "ty": re.sub(r"(?<=[a-z])(?=[A-Z])", " ", note["subject"]["type"]).lower(),
        "t": note["subject"]["title"], "url": web_url(note), "st": "", "a": "", "c": at, "u": at, "b": "",
        "rel": [REL[reason]] if reason in REL else [], "lm": "", "lb": [], "as": [], "cc": 0, "ev": [event],
    }


class Builder:
    def __init__(self, gh, me):
        self.gh, self.me, self.names = gh, me["login"], set(me["names"])
        self.avatars = {}

    def seen(self, u):
        if u and u.get("avatar_url"):
            self.avatars[login(u)] = u["avatar_url"]
        return login(u)

    def build(self, note, since=None):
        """The full item. since widens the window of activity, for threads kept longer than usual."""
        kind, url = note["subject"]["type"], note["subject"].get("url")
        try:
            if kind in ("Issue", "PullRequest") and url:
                return self.thread(note, since)
            if kind == "CheckSuite":
                return self.failed_run(note)
            if kind in ("Release", "Commit") and url:
                return self.simple(note, self.gh.get(url))
        except GitHubError as e:
            if e.temporary:
                raise
        return bare(note)

    def mentions(self, body, org):
        """(me, team). Code and quoted lines are left out, so quoting a mention does not count as one."""
        s = re.sub(r"```.*?```|`[^`]*`|<!--.*?-->", " ", body or "", flags=re.S)
        s = "\n".join(line for line in s.split("\n") if not line.lstrip().startswith(">"))
        me = bool(re.search(rf"(?<![\w/.-])@{re.escape(self.me)}(?![\w-])", s, re.I))
        team = re.search(rf"(?<![\w/.-])@{re.escape(org)}/([\w-]+)", s, re.I)
        return me, team.group(1) if team else None

    # ---- issues and pull requests ----

    def thread(self, note, since=None):
        repo, number = note["repository"]["full_name"], note["subject"]["url"].rsplit("/", 1)[-1]
        issue = self.gh.get(f"/repos/{repo}/issues/{number}")
        is_pr = "pull_request" in issue
        since = min(since or note["updated_at"], shift(note["updated_at"], days=-DAYS), shift(issue["updated_at"], days=-DAYS))
        inline = self.gh.pages(f"/repos/{repo}/pulls/{number}/comments") if is_pr else []
        ev = self.events(repo, issue, inline, self.gh.pages(f"/repos/{repo}/issues/{number}/timeline"), since)
        mine = [e for e in ev if e["w"] == self.me]
        rel = []
        if login(issue["user"]) == self.me: rel.append("author")
        if any(login(a) == self.me for a in issue.get("assignees") or []): rel.append("assignee")
        if any(e["k"] == "review_requested" for e in ev): rel.append("reviewer")
        if any(e["k"] in ("approved", "changes_requested", "review_comment") for e in mine): rel.append("reviewed")
        if any(e["k"] == "comment" for e in mine): rel.append("commented")
        if any(e.get("m") for e in ev): rel.append("mentioned")
        if is_pr and issue["pull_request"].get("merged_at"): state = "merged"
        elif issue["state"] == "closed": state = "not planned" if issue.get("state_reason") == "not_planned" else "closed"
        else: state = "draft" if issue.get("draft") else "open"
        recent = [e for e in ev if e["at"] >= since and e["k"] != "own"]
        # a request or an assignment can be older than the window: keep what caused it while it is open
        for k in ("review_requested", "assigned"):
            last = [e for e in ev if e["k"] == k]
            if last and last[-1] not in recent and state in ("open", "draft"): recent.insert(0, last[-1])
        prior = [e for e in ev if e["k"] in ("comment", "approved", "changes_requested", "review_comment") and e not in recent][-1:]
        for e in prior: e["old"] = 1
        item = {
            "i": item_id(note), "r": repo, "n": issue["number"], "k": "pr" if is_pr else "issue",
            "t": issue["title"], "url": issue["html_url"], "st": state, "a": self.seen(issue["user"]),
            "c": issue["created_at"], "u": issue["updated_at"], "b": clean(issue.get("body"), 8000), "rel": rel,
            "lm": mine[-1]["at"] if mine else "", "lb": [{"n": l["name"]} for l in issue.get("labels", [])][:6],
            "as": [self.seen(a) for a in issue.get("assignees") or []], "cc": issue.get("comments", 0), "ev": prior + recent[-60:],
        }
        if len(recent) > 60: item["more"] = len(recent) - 60
        if is_pr and rel and state in ("open", "draft"): self.pull_details(item)
        return item

    def events(self, repo, issue, inline, timeline, since):
        """One thread's timeline in one shape."""
        org, ev = repo.split("/")[0], []

        def add(k, who, at, x="", u="", **more):
            e = {"k": k, "w": self.seen(who), "at": at, "x": x, "u": u, "b": 1 if is_bot(who) else 0, **more}
            ev.append({a: b for a, b in e.items() if b or a in ("k", "w", "at")})

        def code(c, bot):
            return {"p": c["path"], "l": c.get("line") or c.get("original_line"), "x": clean(c.get("body"), 1500 if bot else 6000),
                    "u": c["html_url"], "h": "\n".join((c.get("diff_hunk") or "").split("\n")[-4:])[-500:]}

        me, team = self.mentions(issue.get("body"), org)
        add("opened_pr" if "pull_request" in issue else "opened_issue", issue["user"], issue["created_at"], m=me, tm=team)
        by_review, used = {}, set()
        for c in inline:
            by_review.setdefault(c.get("pull_request_review_id"), []).append(c)
        for t in timeline:
            k, who = t["event"], t.get("actor") or t.get("user")
            at = t.get("submitted_at") or t.get("created_at")
            if k == "commented":
                me, team = self.mentions(t.get("body"), org)
                add("comment", who, at, clean(t.get("body"), 2500 if is_bot(who) else 12000), t["html_url"], m=me, tm=team)
            elif k == "reviewed" and at:
                notes = by_review.get(t["id"], [])
                used.add(t["id"])
                verdict = {"approved": "approved", "changes_requested": "changes_requested"}.get(t["state"].lower(), "review_comment")
                texts = [t.get("body") or ""] + [c.get("body") or "" for c in notes]
                if verdict == "review_comment" and not any(x.strip() for x in texts) and at < since:
                    continue
                hits = [self.mentions(x, org) for x in texts]
                add(verdict, who, at, clean(t.get("body"), 2500 if is_bot(who) else 12000), t["html_url"],
                    m=any(h[0] for h in hits), tm=next((h[1] for h in hits if h[1]), None),
                    il=[code(c, is_bot(who)) for c in notes[:20]], iln=len(notes))
            elif k == "review_requested":
                to = t.get("requested_reviewer")
                if to and login(to) == self.me:
                    add("review_requested", t.get("review_requester") or who, at)
                elif t.get("requested_team"):
                    add("team_mention", who, at, tm=t["requested_team"].get("slug") or t["requested_team"].get("name"), rq=1)
            elif k == "assigned" and login(t.get("assignee")) == self.me:
                add("assigned", t.get("assigner") or who, at)
            elif k == "committed":
                name = (t.get("author") or {}).get("name") or (t.get("committer") or {}).get("name") or "someone"
                ev.append({"k": "commits", "w": self.me if name in self.names else name, "at": (t.get("committer") or {}).get("date") or issue["created_at"],
                           "x": (t.get("message") or "").split("\n")[0][:120], "u": t.get("html_url", "")})
            elif k in ("merged", "closed", "reopened"):
                add(k, who, at)
            elif k == "ready_for_review":
                add("ready", who, at)
            elif k == "renamed":
                add("renamed", who, at, f"{t['rename']['from']} → {t['rename']['to']}"[:300])
            elif k in ("labeled", "unlabeled"):
                add("labeled", who, at, ("Added " if k == "labeled" else "Removed ") + t["label"]["name"])
            elif k == "cross-referenced":
                s = (t.get("source") or {}).get("issue") or {}
                if s:
                    add("xref", who, at, f"{s.get('repository', {}).get('full_name', repo).split('/')[-1]}#{s['number']} {s['title']}"[:200], s.get("html_url", ""))
            elif k in ("milestoned", "demilestoned", "added_to_project_v2", "project_v2_item_status_changed", "sub_issue_added", "parent_issue_added", "blocked_by_added", "blocking_added"):
                add("planning", who, at)
            # "mentioned" and "subscribed" name the person it happened to, not someone who did something
            elif login(who) == self.me and at and k not in ("mentioned", "subscribed", "unsubscribed", "assigned", "unassigned"):
                ev.append({"k": "own", "w": self.me, "at": at})
        # replies that belong to a review the timeline did not carry
        for rid, cs in by_review.items():
            if rid not in used:
                c = cs[-1]
                add("review_comment", c["user"], c["created_at"], "", c["html_url"], m=any(self.mentions(x.get("body"), org)[0] for x in cs),
                    iln=len(cs), il=[code(x, is_bot(x["user"])) for x in cs[:20]])
        ev = sorted((e for e in ev if e["at"]), key=lambda e: e["at"])
        if any(e["k"] == "merged" for e in ev):  # a merge also reports "closed"
            ev = [e for e in ev if e["k"] != "closed"]
        out = []
        for e in ev:  # fold runs of commits into one push
            if e["k"] == "commits" and out and out[-1]["k"] == "commits" and out[-1]["w"] == e["w"]:
                p = out[-1]
                p.update(n=p.get("n", 1) + 1, at=e["at"], u=e["u"], x="\n".join((p["x"] + "\n" + e["x"]).split("\n")[-5:]))
            else:
                out.append(e)
        return out

    def pull_details(self, item):
        """Size, reviewers and checks."""
        try:
            p = self.gh.get(f"/repos/{item['r']}/pulls/{item['n']}")
            item.update(add=p["additions"], rem=p["deletions"], files=p["changed_files"], rq=[self.seen(u) for u in p["requested_reviewers"]])
            item["pend"] = 1 if self.me in item["rq"] else 0
            if p.get("mergeable_state") == "dirty": item["conf"] = 1
            runs = self.gh.get(f"/repos/{item['r']}/commits/{p['head']['sha']}/check-runs?per_page=100")["check_runs"]
        except GitHubError as e:
            if e.temporary: raise
            return
        bad = [r["name"] for r in runs if r["conclusion"] in FAILED]
        if runs:
            item["ci"] = {"s": "failing" if bad else "running" if any(r["status"] != "completed" for r in runs) else "passing", "f": bad[:6]}

    # ---- everything else ----

    def failed_run(self, note):
        """GitHub names the workflow and branch only in the title, so find the run it means."""
        item, repo, at = bare(note), note["repository"]["full_name"], note["updated_at"]
        runs = self.gh.get(f"/repos/{repo}/actions/runs?per_page=50&created=%3E%3D{shift(at, days=-1)}")["workflow_runs"]
        title = note["subject"]["title"]
        fits = [r for r in runs if r["conclusion"] in FAILED and title.startswith(r["name"] or "\0") and r["head_branch"] in title]
        if not fits:
            return item
        secs = lambda t: datetime.fromisoformat(t.replace("Z", "+00:00")).timestamp()
        run = min(fits, key=lambda r: abs(secs(r["updated_at"]) - secs(at)))
        lines = []
        for j in self.gh.get(f"/repos/{repo}/actions/runs/{run['id']}/jobs?per_page=50")["jobs"]:
            if j["conclusion"] in FAILED:
                step = next((s["name"] for s in j.get("steps") or [] if s["conclusion"] == "failure"), None)
                lines.append(f"- **{j['name']}**" + (f" failed at “{step}”" if step else " failed"))
        text = f"Run for “{(run.get('display_title') or '')[:140]}”.\n\n" + "\n".join(lines[:10])
        return {**item, "k": "ci", "st": "failed", "a": self.me, "url": run["html_url"], "rel": ["author"],
                "ev": [{"k": "ci_failed", "w": "GitHub Actions", "at": at, "u": run["html_url"], "x": text}]}

    def simple(self, note, d):
        """A release or a commit."""
        item, who = bare(note), d.get("author")
        text = d.get("body") or (d.get("commit") or {}).get("message") or ""
        event = {**item["ev"][0], "x": clean(text, 8000), "u": d.get("html_url", "")}
        if who and event["k"] == "other": event["w"] = self.seen(who)
        return {**item, "url": d.get("html_url") or item["url"], "ev": [event]}
