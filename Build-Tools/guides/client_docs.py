# The client documentation: the topics a client needs. Topics about our own work are left out, and every link to them becomes plain text.
import re, os
DROP = set("new understanding embedding indexing searching promises proof collect prepare-kit handover wrong-answer folders run-local change tests release write-docs history open more versions "
           "processes proc-match proc-change proc-find proc-terms".split())
gone = lambda to: (k := to.split("/")[0]) in DROP or k.startswith("proc") or k in ("c-proc", "c-dev") or (k == "words" and False)
def text(b):
    b = re.sub(r"\[\[([\w-]+(?:/[\w-]+)?)\|((?:(?!\]\]).)*)\]\]", lambda m: m.group(2) if gone(m.group(1)) else m.group(0), b)
    return re.sub(r'<a href="#/([\w/-]+)">((?:(?!</a>).)*)</a>', lambda m: m.group(2) if gone(m.group(1)) else m.group(0), b, flags=re.S)
def fit(groups, g):
    import facts
    out = []
    for x in groups:
        x["articles"] = [a for a in x["articles"] if not gone(a["id"])]
        for a in x["articles"]: a["body"] = text(a["body"]); a["lead"] = text(a["lead"])
        if x["articles"]: out.append(x)
    ids = {a["id"] for x in out for a in x["articles"]}
    facts.KIND = {k: v for k, v in facts.KIND.items() if k in ids}
    facts.HOW = {k: (w, t, " ".join(b for b in before.split() if b in ids), text(after)) for k, (w, t, before, after) in facts.HOW.items() if k in ids}
    facts.SHORT = {k: [text(x) for x in v] for k, v in facts.SHORT.items() if k in ids}
    for w in g["WORDS"]:
        if w.get("page") and gone(w["page"]): w["page"] = None
    g["UI"][:] = [u for u in g["UI"] if not gone(u[1])]
    for k in [k for k, v in g["PLACES"].items() if v[0] not in ids]: del g["PLACES"][k]
    for k in list(g["RELATED"]): g["RELATED"][k] = " ".join(r for r in g["RELATED"][k].split() if r in ids)
    g["LINKS"] = {k: v for k, v in g["LINKS"].items() if not gone(v)}
    return out
