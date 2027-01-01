# (31 Dec 2026, owner: "row-level security" led to a page that only named it) Every inner link of the built documentation: do the words of the link stand
# where the reader lands, in the heading there or in what is on the screen at first? A word of the glossary must always. Another link that fails stands in
# links-reviewed.txt after somebody read both ends ("Is it down?" may lead to "When a part fails"); a new one stops the build.
#   python -X utf8 links_land.py          what fails and is not reviewed
import collections, html, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__)); REVIEWED = os.path.join(HERE, "links-reviewed.txt")
STOP = set("the and for how what with your from this that when into page here open see more its are can does who which not you use step steps read".split())
strip = lambda s: html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s))).strip()
stem = lambda w: re.sub(r"(?:ies|ings?|ed|es|s|ation|ion)$", "", w)
words = lambda s: [stem(w) for w in re.findall(r"[a-z0-9%]{3,}", s.lower()) if w not in STOP]
def failing(file):
    t = re.sub(r'"data:[^"]+"', '""', open(file, encoding="utf-8").read()); t = re.sub(r"<script>.*?</script>", "", t, flags=re.S)
    arts = {m.group(1): m.group(2) for m in re.finditer(r'<article[^>]*data-id="([^"]+)"[^>]*>(.*?)</article>', t, re.S)}; title = {k: strip(re.search(r"<h1>(.*?)</h1>", v, re.S).group(1)) for k, v in arts.items()}
    def land(h):
        p = h[2:].split("/"); v = arts[p[0]]
        if len(p) == 1: return title[p[0]], strip(v)[:900]
        i = v.find(f'id="{p[1]}"'); seg = v[v.rfind("<", 0, i):]; hd = re.match(r"<(h\d|figure)[^>]*>(.*?)</\1>", seg, re.S); return strip(hd.group(2))[:160] if hd else "", strip(seg)[:320 if not hd else 700]
    kinds = collections.OrderedDict()
    for a, v in arts.items():
        for m in re.finditer(r'<a ([^>]*)href="(#/[^"]*)"([^>]*)>(.*?)</a>', v, re.S):
            x = strip(m.group(4))
            if 'class="hl"' not in m.group(0) and words(x): kinds.setdefault((x, m.group(2), "data-w=" in m.group(0)), a)
    out = []
    for (x, h, w), a in kinds.items():
        if not w and (title[h[2:].split("/")[0]].lower() in x.lower() or re.match(r"(Topic \d|Next chapter|Previous chapter|\d+\. )", x)): continue
        if h.startswith("#/words/"): continue   # (the glossary itself: the word stands in its line)
        hd, near = land(h); ws = set(words(x)); inh = ws & set(words(hd))
        if inh and len(inh) * 2 >= len(ws) or ws <= set(words(near[:320 if w else 900])): continue
        out.append((x, h, w, a, hd))
    return out, len(kinds)
def check(file):
    ok = set(open(REVIEWED, encoding="utf-8").read().split("\n")); bad, n = failing(file); left = [b for b in bad if b[2] or f"{b[0]} -> {re.sub('-[0-9]+$', '', b[1])}" not in ok]
    assert not left, "links that land beside their topic (links_land.py): " + "; ".join(f"{x!r} on {a} -> {h} [{hd[:40]}]" for x, h, w, a, hd in left[:12])
    return n
if __name__ == "__main__":
    file = os.path.join(HERE, "..", "..", "Ask-My-Model-Documentation.html"); bad, n = failing(file); print(n, "kinds of links,", len(bad), "reviewed or wrong")
    if "review" in sys.argv: open(REVIEWED, "w", encoding="utf-8", newline="\n").write("\n".join(sorted({f"{x} -> {re.sub('-[0-9]+$', '', h)}" for x, h, w, a, hd in bad if not w})) + "\n")
    print("\n".join(f"{'WORD ' if w else ''}{x!r} on {a} -> {h} [{hd[:60]}]" for x, h, w, a, hd in bad if w or "all" in sys.argv))
