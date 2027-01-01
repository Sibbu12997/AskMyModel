# Ask My Model documentation: the questions and messages a reader can copy into the question box (29 Dec 2026, owner: "where questions are there need
# copyable form"). One list for the documentation and every guide. Each one is a whole message that the program understands: check-questions.js asks them
# all. A phrase that is only a part ("from max date", "by year"), or that is quoted as a mistake, stands in PARTS and gets no button.
# A new question in a text that stands in neither list stops the build.
import html, re
import blocks

ASK = {x.strip().lower() for x in """
total sales last month | total sales this month | top 10 customers by sales this year | top 10 customers by sales | top 10 customers | sales by route in September | sales trend last six months
sales by year and month | sales by month by area as a column chart | sales this month vs last month | this month vs last month | routes with wastage above 3% | items where sales value grew but volume fell
why did sales drop last week? | sales by customer this month as a table | list the processes | list the process | load process | returns process | how do I take a bad return | what can you do | what can you do?
sales last month | sales by area | sales by route | sales for route R101 | routes with sales below 50000 | are you sure? | sales is wrong | how to increase sales | how to sell an item | who is the salesman | show me the data
why india lost match today | sales by month this year vs last year | customers whose sales went up while collection went down | routes where both sales and collection dropped | sales up by value but not by volume
wastage % as gauge | sales by salesman as a table | which customers have no sales | sales trend by month | sales by month as an area chart | sales by year and month by area in column chart | sales by area by month
sales by area by month as a ribbon chart | sales this year vs last year | sales growth by area | areas where sales fell but returns increased | what changed? | sales by area and route as a decomposition tree
first and last sale date by area as a gantt | top 5 routes by wastage last month | total outstanding by route | who is late with payments | customers by overdue amount | dues by customer
which brands are dying | brands with the biggest drop in sales this month vs last month | what ended in the bin | visits where we sold nothing | did not pay on time
steps for settlement | cashier responsibilities | why is one invoice red | what happens when the cash does not match | customer wants a second fridge | how do i give some of my stock to a colleague
the shop was closed when i arrived, what now | who lets me visit a shop that is not on my list | can i sell to a shop that owes us too much | bad returns by route last month | how many trips are not endorsed
where do the broken bottles go in the evening | load nahi dikh raha | sales trend last six months from max date | months where value grew but volume fell | how many shops still owe us
how full are our vans when they leave in the morning by route | how many shops did we lose this year | which salesman wastes the most time between shops | how much money do shops still owe | sales by week this year | van load by route | load by route | how do I do a load transfer | how to do settlement | how is wastage % calculated
""".replace("\n", "|").split("|") if x.strip()}
# said after an answer: they change it
NEXT = {x.strip().lower() for x in """by area | only Riyadh | top 5 | vs last month | by route, not by area | I asked for sales, not litres | last month, not this month | I didn't ask for litres | by customer
""".replace("\n", "|").split("|") if x.strip()}
PARTS = {x.strip().lower() for x in """last month | sales by week | this month | total outstanding | money shops still have to give us | how, why, who | how, why, who, what to do | what to do | by route | by item | sales in our company | which to us most money
sales last year | goods thrown in the bin | how many, total, top 10, last month, by route, which customers | are you sales value hero | sales table | by what ended in the bin | refuse to buy | can you endorse my trip
sales that grow by value but drop by volume | last six months from max date | value grew but volume fell | last six months by year | who | sales last month's | why | sales | show | sales value | sales value hero | price went up but volume went down | sales by month | i don't know | did you mean ... | total outstanding: open balance of all invoices ... | did not pay
""".replace("\n", "|").split("|") if x.strip()}
LOOKS = re.compile(r"^(?:total|sales|top|which|who|whose|why|what|how|show|list|customers|routes|areas|items|months|visits|wastage|first|dues|brands|steps|where|can|are|did|i |bad returns)\b", re.I)
norm = lambda t: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", "", t))).strip().lower()
seen, missing = set(), []

def say(inner):
    return f'<span class="say"><code>{inner}</code><button type="button" class="ci qs" onclick="cp(this)" aria-label="Copy this question" title="Copy this question">{blocks.ICON}</button></span>'
def known(t):
    k = norm(t)
    if k in ASK or k in NEXT: seen.add(k); return True
    return False
def mark(page, where=""):
    """A copy button on every whole question: in slanted text, in bold follow-ups, and where a table cell, a list line or a picture's caption is one."""
    def slant(m):
        if known(m.group(1)): return say(m.group(1))
        k = norm(m.group(1))
        if not (k in PARTS or len(k.split()) < 3 or not LOOKS.search(k)): missing.append((where, m.group(1)))
        return m.group(0)
    parts = re.split(r"(<pre>.*?</pre>|<h[1-4][^>]*>.*?</h[1-4]>)", page, flags=re.S); out = []
    for x in parts:
        if x.startswith(("<pre", "<h")): out.append(x); continue
        x = re.sub(r"<i>((?:(?!</?i>).)*?)</i>", slant, x, flags=re.S)
        x = re.sub(r"<b>((?:(?!</?b>).)*?)</b>", lambda m: say(m.group(1)) if known(m.group(1)) else m.group(0), x)
        x = re.sub(r"(<td[^>]*>|<li>)((?:(?!</?(?:td|li|ul|ol|table)\b).)*?)(</td>|</li>)", lambda m: m.group(1) + say(m.group(2)) + m.group(3) if "class=\"say\"" not in m.group(2) and known(m.group(2)) else m.group(0), x, flags=re.S)
        out.append(x)
    return "".join(out)
def finish(folder):
    """After the build: no question without a decision, and none in the list that stands nowhere. The list goes to check-questions.js."""
    import json, os
    assert not missing, ("questions that are in neither list of questions.py:", sorted(set(missing)))
    ASK.intersection_update(seen); NEXT.intersection_update(seen)   # (the list is shared with topics that are not in this edition)
    json.dump({"ask": sorted(ASK), "next": sorted(NEXT)}, open(os.path.join(folder, "questions.json"), "w", encoding="utf-8", newline="\n"), ensure_ascii=False, indent=1)
# the arrows of a change, in the colours of the question box: green is good, red is bad (up or down, whatever the figure needs)
GOOD = lambda t: f'<span class="ar g">{t}</span>'
BAD = lambda t: f'<span class="ar b">{t}</span>'
UP, DOWN = "&#9650;", "&#9660;"
EXAMPLE = ('<table class="arx"><tr><th>Figure</th><th>It goes up</th><th>It goes down</th></tr>'
    f'<tr><td>Sales, litres, collection</td><td>{GOOD(UP + " 97.2K, 11%")} good</td><td>{BAD(DOWN + " 29.3K, 4.2%")} bad</td></tr>'
    f'<tr><td>Returns, wastage, outstanding</td><td>{BAD(UP + " 76.8K, 11%")} bad</td><td>{GOOD(DOWN + " 12.4K, 3%")} good</td></tr></table>\n')
CSS = '.ar{font-weight:600;white-space:nowrap}.ar.g{color:var(--ok,#107c10)}.ar.b{color:var(--stop,#b3261e)}.say{display:inline-flex;align-items:center;max-width:100%}.say code{font:14px/1.45 "Segoe UI",system-ui,Arial,sans-serif;background:var(--accbg,#efedfd);color:var(--fg,#1b1740);border-radius:13px;padding:3px 11px;overflow-wrap:anywhere}.say code b{font-weight:600}@media print{.say code{background:none;padding:0;font-style:italic}}'
