# Ask My Model guides: the page builder (one self-contained HTML file per guide: pictures inside, copy buttons, prints well)
import html, re, base64, os
import blocks, questions
HERE = os.path.dirname(os.path.abspath(__file__))
PC, LX, WIN, GB, ANY = "On your PC: PowerShell", "On the Linux server", "On the Windows server: PowerShell as Administrator", "On your PC: Git Bash", "Any PC: PowerShell"
def esc(t): return html.escape(t, quote=False)
def p(t, c=""): return f'<p{" class="+chr(34)+c+chr(34) if c else ""}>{t}</p>\n'
def h3(t): return f"<h3>{t}</h3>\n"
def ul(*x): return "<ul>" + "".join(f"<li>{i}</li>" for i in x) + "</ul>\n"
def ol(*x): return "<ol>" + "".join(f"<li>{i}</li>" for i in x) + "</ol>\n"
def cmd(where, text, after="", lang=None):
    return blocks.block(where, text, lang) + (f'<p class="see">You should see: {after}</p>\n' if after else "")
def note(t, kind="note"):
    head = {"note": "Good to know", "warn": "Careful", "stop": "Important", "check": "Check"}[kind]
    return f'<div class="box {kind}"><b>{head}.</b> {t}</div>\n'
def table(head, *rows): return '<div class="tw"><table><tr>' + "".join(f"<th>{h}</th>" for h in head) + "</tr>" + "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows) + "</table></div>\n"
def img(name, cap, w=720):
    b = base64.b64encode(open(os.path.join(HERE, "img", name + ".png"), "rb").read()).decode()
    return f'<figure><img alt="{html.escape(cap)}" style="max-width:min(100%,{w}px)" src="data:image/png;base64,{b}"><figcaption>{cap}</figcaption></figure>\n'
def flow(*steps): return '<div class="flow">' + "".join(f"<div><b>{a}</b><span>{b}</span></div>" for a, b in steps) + "</div>\n"
def way(kind, t): return f'<p class="way {dict(a="auto", m="man").get(kind, "opt")}"><b>{dict(a="Automatic", m="Manual").get(kind, kind)}</b> {t}</p>\n'
def sec(title, *body): return (title, "".join(body))
# ---- the visual's own logo (Visual\Source\assets\icon.png), and links.  In any text: [[topic|words]] or [[https://...|words]].
# In the documentation a topic is a page. In a guide it is the section of that name; when the guide hasn't got it, the guide that has; in a
# client's guide (sent alone) the words stay words. TOPIC says which section is which topic.
LOGO = "data:image/png;base64," + base64.b64encode(open(os.path.join(HERE, "img", "logo.png"), "rb").read()).decode()
MARK = re.compile(r"\[\[(https?://[^|\]\s]+|[a-z][\w-]*(?:/[\w-]+)?)\|(.+?)\]\]", re.S)
def ext(url, text): return f'<a class="ext" href="{html.escape(url)}" target="_blank" rel="noopener noreferrer">{text}</a>'
TOPIC = {k.lower(): v for k, v in {"Register the app in Microsoft Entra": "entra", "Power BI admin settings": "tenant", "Give people access to the reports": "report-access", "Teach the AI your report": "teach", "What you need": "needs", "Sign in to the server for the first time": "server-login",
    "Prepare the data disk": "server-disk", "Copy the kit to the server": "server-copy", "Install Ask My Model": "server-install", "Set the server's time zone": "server-zone", "Restore a backup": "restore", "Manual installation, part by part": "server-manual", "Everyday commands at the server": "commands",
    "Update to a new version": "update", "Update, go back, remove": "update", "Give the server its web address": "address", "Install the Server Panel on your PC": "panel-install", "Connect the panel: the first admin": "panel-first", "Add more people to the panel": "panel-people", "Locked out: lost PC, key or password": "locked-out",
    "Use the panel every day": "daily", "Choose the visual": "visual-choose", "Get the visual file": "visual-get", "Import it into a report": "visual-import", "Connect the visual to its report": "visual-connect", "Check it": "visual-check", "Test before you go live": "golive", "The AI model's licence": "models", "Problems and fixes": "problems",
    "Sign in once": "sign-in", "Ask a question": "ask", "Collect a server log": "logs", "Backups": "backup", "Build": "release", "Get help": "get-help"}.items()}
ALIAS = {"backup": "commands", "remove": "update", "server-copy": "server-install"}
_srv = "needs server-login server-install address server-zone commands restore update server-manual models".split()
OTHER = {t: ["Server-Kit/SETUP-GUIDE-Linux.html", "Server-Kit/SETUP-GUIDE-Windows.html"] for t in _srv}
OTHER.update({"server-disk": ["Server-Kit/SETUP-GUIDE-Linux.html"]}, **{t: ["Server-Panel/SETUP-GUIDE.html"] for t in ("panel-install", "panel-people", "locked-out", "panel-first")}, **{t: ["Documentation/Setup-Guide.html"] for t in ("visual-choose", "visual-get", "visual-import", "visual-connect", "visual-check")},
    **{t: ["Documentation/Setup-Guide.html"] for t in ("entra", "tenant", "report-access", "teach")}, logs=["Documentation/Setup-Guide.html"], daily=["Documentation/Setup-Guide.html"], release=["Build-Tools/SETUP-GUIDE.html"])
def _kind(t): return next((k for k in ("linux", "windows") if t.lower().startswith(k + " server: ")), "")
def _ids(sections):
    out = []
    for i, (t, _) in enumerate(sections, 1):
        k = _kind(t); a = TOPIC.get((t.split(": ", 1)[1] if k else t).lower()); x = (a + ("-" + k if k else "")) if a else f"s{i}"
        out.append(x if x not in out else f"s{i}")
    return out
def link_up(text, ids, own, kind, rel, client):
    def f(m):
        a, w = m.group(1), m.group(2)
        if a.startswith("http"): return ext(a, w)
        for t in (a, ALIAS.get(a)):
            if not t: continue
            if own in (t, f"{t}-{kind}"): return w
            hit = [x for x in ids if x == t or x == f"{t}-{kind}"]
            if hit: return f'<a href="#{hit[0]}">{w}</a>'
            two = [x for x in (t + "-linux", t + "-windows") if x in ids]
            if len(two) == 2 and not kind: return f'{w} (<a href="#{two[0]}">Linux</a>, <a href="#{two[1]}">Windows</a>)'
            if two and not kind: return f'<a href="#{two[0]}">{w}</a>'
        if client or a not in OTHER: return w
        go = [f"{rel}{g}#{a}" for g in OTHER[a]]
        return f'<a href="{go[0]}">{w}</a>' if len(go) == 1 else f'{w} (<a href="{go[0]}">Linux</a>, <a href="{go[1]}">Windows</a>)'
    return MARK.sub(f, text)
CSS = """
:root{--b:#4c3fd6;--navy:#241a66;--gold:#14b8a6;--t:#1b1740;--m:#56637a;--l:#dfe5ec;--s:#f8fafc}
*{box-sizing:border-box}html{scroll-padding-top:16px}body{font:15px/1.6 "Segoe UI",Arial,sans-serif;color:var(--t);margin:0;background:#fff}
.bar{background:var(--navy);color:#fff;border-bottom:3px solid var(--gold);display:flex;align-items:center;gap:12px;padding:10px 22px;-webkit-print-color-adjust:exact;print-color-adjust:exact}.bar img{width:38px;height:38px;border-radius:9px;border:1px solid rgba(255,255,255,.28)}.bar b{font-size:17px;font-weight:600}.bar span{margin-left:auto;display:flex;gap:20px;font-size:14px}.bar a{color:#dbe7f7}.bar a:hover{color:#fff}
main{max-width:900px;margin:0 auto;padding:26px 22px 60px}
header{border-bottom:1px solid var(--l);padding-bottom:14px;margin-bottom:18px}h1{font-size:28px;line-height:1.25;margin:0 0 6px}
@media(min-width:1180px){main.has{max-width:1220px;display:grid;grid-template-columns:270px minmax(0,1fr);column-gap:40px;grid-template-rows:auto auto 1fr auto}main.has>*{grid-column:2}main.has>nav{grid-column:1;grid-row:1/5;align-self:start;position:sticky;top:16px;max-height:calc(100vh - 32px);overflow:auto;margin:0}main.has>nav ol{columns:1}main.has>nav a{text-decoration:none;color:var(--t)}main.has>nav a:hover{color:var(--b);text-decoration:underline}main.has>nav a.on{color:var(--b);font-weight:600}main.has>.txt>section:first-child h2{margin-top:12px}}
.up{position:fixed;right:18px;bottom:18px;background:var(--navy);color:#fff;text-decoration:none;border-radius:22px;padding:8px 16px;font-size:14px;box-shadow:0 2px 10px rgba(4,28,68,.3)}.up:not(.show){display:none}
a.ext:after{content:"\\2197";font-size:.8em;margin-left:2px;text-decoration:none;display:inline-block}section:target h2,h2:target{background:linear-gradient(90deg,#fff3d6,transparent)}
.sub{color:var(--m);margin:0}h2{font-size:20px;margin:38px 0 8px;padding-top:12px;border-top:1px solid var(--l)}h3{font-size:16px;margin:22px 0 6px}
h2 .n{color:var(--b);margin-right:8px}nav{background:var(--s);border:1px solid var(--l);border-radius:8px;padding:12px 18px;margin:16px 0}nav b{display:block;margin-bottom:4px}
nav ol{columns:2;column-gap:30px;margin:0;padding-left:22px}nav li{break-inside:avoid}a{color:var(--b)}li{margin:4px 0}
code{font:13px Consolas,monospace;background:#eef1f4;padding:1px 5px;border-radius:4px;overflow-wrap:anywhere}
.cmd{border:1px solid #cbd3dc;border-radius:8px;margin:10px 0;overflow:hidden;break-inside:avoid}.where{display:flex;justify-content:space-between;align-items:center;background:#e9eef4;font-size:12.5px;font-weight:600;padding:4px 6px 4px 12px}
.where button{font:12px "Segoe UI";border:1px solid #b6c0cc;background:#fff;border-radius:5px;padding:3px 10px;cursor:pointer}.where button:focus-visible{outline:2px solid var(--b)}
pre{margin:0;padding:11px 14px;font:13px/1.55 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:#fbfcfd}var{font-style:normal;color:#9a3412;font-weight:600}
.see{color:var(--m);margin:-2px 0 12px;font-size:14px}.box{border-left:4px solid var(--b);background:#eef5fc;padding:9px 14px;border-radius:0 6px 6px 0;margin:12px 0;break-inside:avoid}
.box.warn{border-color:#8a5200;background:#fff7e8}.box.stop{border-color:#b3261e;background:#fdeeee}.box.check{border-color:#107c10;background:#edf8f0}
.tw{overflow-x:auto}table{border-collapse:collapse;width:100%;margin:10px 0;font-size:14px}th,td{text-align:left;vertical-align:top;padding:7px 10px;border:1px solid var(--l)}th{background:var(--s)}tr{break-inside:avoid}
figure{margin:14px 0;break-inside:avoid}figure img{border:1px solid #cbd3dc;border-radius:6px;display:block;max-width:100%;height:auto}.mk{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:#14b8a6;color:#241a66;font-weight:700;font-size:12px;-webkit-print-color-adjust:exact;print-color-adjust:exact}figcaption{color:var(--m);font-size:13px;margin-top:5px}
.flow{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:8px;margin:12px 0;counter-reset:f}.flow div{border:1px solid var(--l);border-top:3px solid var(--gold);border-radius:6px;padding:8px 11px;font-size:13.5px;line-height:1.4;break-inside:avoid;counter-increment:f}.flow b{display:block}.flow b:before{content:counter(f) ". "}
.way{font-size:15px;margin:18px 0 6px}.way>b:first-child{color:#fff;border-radius:4px;padding:2px 9px;margin-right:6px;font-size:13px}.auto>b:first-child{background:#107c10}.man>b:first-child{background:#5b6472}.opt>b:first-child{background:#e4ecf5;color:#1f2937}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:12px}.cards a{display:block;border:1px solid var(--l);border-radius:8px;padding:13px 15px;text-decoration:none;color:var(--t)}.cards a:hover{border-color:var(--b)}.cards b{display:block;color:var(--b);font-size:16px}
.fill td{height:36px}.fill2 td:first-child{width:44%}.tick li{list-style:none;margin-left:-22px}.tick li:before{content:"\\2610  ";font-size:17px}
footer{margin-top:44px;border-top:1px solid var(--l);padding-top:10px;color:var(--m);font-size:13px}
@media(max-width:640px){nav ol{columns:1}h1{font-size:23px}}
@media print{figure img{max-height:112mm;width:auto}figure:has(+.tw .mk){break-after:avoid}footer img{width:26px!important;height:26px!important}footer{margin-top:10px!important;padding-top:8px!important;font-size:9pt}footer p{margin:3px 0!important}.fb b{display:block}.tw:has(.mk){break-inside:avoid}.up,.bar span{display:none!important}.bar{border-radius:6px;margin-bottom:14px}a.ext:after{content:none}main{max-width:none;padding:0}.where button{display:none}h2,h3,.way,tr:first-child{break-after:avoid}.see{break-before:avoid}section>p{orphans:3;widows:3}body{font-size:11.5pt}a{color:var(--b);text-decoration:none}@page{margin:16mm 14mm 18mm;@bottom-right{content:counter(page) " / " counter(pages);font:9pt "Segoe UI",Arial;color:#5b6472}}}
"""
# ---- on the screen a guide has the documentation's look (docsite.py); CSS above is for paper only
GCSS = """
.bar,.gd>nav,.gd h2 .hl,.menu[hidden],.side[hidden]{display:none!important}.gd tr:has(td)>th{vertical-align:top;font-size:15px;color:var(--fg);padding:11px 18px 11px 0;width:26%}.g{grid-template-columns:var(--w) minmax(0,1fr) minmax(0,var(--col)) minmax(0,1fr)}.g.solo{grid-template-columns:minmax(0,1fr) minmax(0,var(--col)) minmax(0,1fr)}.g.solo main{grid-column:2}
.gd>header{margin-bottom:18px}.gd>header h1{margin:0 0 8px}.sub{color:var(--mut);margin:0;font-size:15px}.intro{font-size:17px;line-height:1.6;color:var(--mut)}.intro code{color:var(--fg)}.intro .cmd,.intro .flow,.intro .box{font-size:15px;color:var(--fg)}.gd h2 .n{color:var(--mut);font-weight:400;margin-right:12px}.gd section{scroll-margin-top:70px}section:target h2{background:none}
.side .gs{display:flex;gap:11px;align-items:center;padding:7px 8px;border-radius:7px;color:var(--sidefg);text-decoration:none;font-size:14px;line-height:1.35}.side .gs:hover{background:var(--sideh)}.side .gs i{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:7px;font-style:normal;font-size:13px;color:var(--sidem);border:1px solid var(--sidel)}.side .gs.on{color:var(--sidehi);background:var(--sideon);box-shadow:inset 3px 0 var(--gold);font-weight:600}.side .gs.on i{background:var(--navy);border-color:var(--navy);color:#fff}[data-theme=dark] .side .gs.on i{background:var(--gold);border-color:var(--gold);color:#241a66}
.fill td{height:40px}.fill2 td:first-child{width:44%}.fill table td{border-left:1px solid var(--line);border-right:1px solid var(--line);padding-left:12px}.fill th{padding-left:12px}.way{margin:26px 0 8px}.way>b:first-child{border-radius:5px}
@media(min-width:821px){.folded .side .gs{justify-content:center;width:48px;height:42px;margin:0 auto;padding:0}.folded .side .gs span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}}
@media(max-width:1360px){.g{grid-template-columns:var(--w) minmax(0,1fr)}.g.solo{grid-template-columns:minmax(0,1fr)}.g.solo main{grid-column:1}}@media(max-width:820px){.g{grid-template-columns:minmax(0,1fr)}.side .gs{padding-top:9px;padding-bottom:9px}.top .lng.t{display:none}}
"""
GJS = """(function(){var $=function(s,r){return (r||document).querySelector(s)},$$=function(s,r){return [].slice.call((r||document).querySelectorAll(s))},side=$('.side'),q=null;%s
$('.menu').setAttribute('aria-expanded',innerWidth>820&&!document.documentElement.classList.contains('folded'));
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&side.classList.contains('open')){$('.shade').onclick();$('.menu').focus()}});
$$('.side .gs').forEach(function(a){a.addEventListener('click',function(){if(innerWidth<=820)$('.shade').onclick()})});
var up=$('.up');up.onclick=function(){glide(window,0)};addEventListener('scroll',function(){up.hidden=scrollY<900},{passive:true});
$$('a[href^="#"]').forEach(function(a){a.addEventListener('click',function(e){var i=a.getAttribute('href').slice(1),t=i==='top'||i==='main'?document.body:document.getElementById(i);if(!t||a.classList.contains('skip')||e.ctrlKey||e.metaKey||e.shiftKey)return;e.preventDefault();history.pushState(null,'','#'+i);run++;glide(window,t===document.body?0:scrollY+t.getBoundingClientRect().top-78)})});
var l=$$('.side .gs'),h=$$('.gd section h2');function spy(){var c=h[0];h.forEach(function(x){if(x.getBoundingClientRect().top<160)c=x});if(c&&innerHeight+scrollY>=document.documentElement.scrollHeight-4)c=h[h.length-1];l.forEach(function(a){var on=c&&a.getAttribute('href')==='#'+c.id;if(on&&!a.classList.contains('on')){var r=a.getBoundingClientRect(),s=side.getBoundingClientRect();if(r.top<s.top+20||r.bottom>s.bottom-20)glide(side,side.scrollTop+r.top-s.top-s.height*.4)}a.classList.toggle('on',!!on)})}var sp=0;addEventListener('scroll',function(){if(!sp)sp=requestAnimationFrame(function(){sp=0;spy()})},{passive:true});spy()})();"""
# what a reader of this guide does next: (file, words) for our own guides, words for a client's
NEXT = {"Power BI and Microsoft": [("Server-Kit/SETUP-GUIDE-Linux.html", "Next: the Linux server"), ("Server-Kit/SETUP-GUIDE-Windows.html", "Next: the Windows server")], "Linux server": [("Server-Panel/SETUP-GUIDE.html", "Next: the Server Panel"), ("Ask-My-Model-Documentation.html#/problems", "Problems and fixes")], "Windows server": [("Server-Panel/SETUP-GUIDE.html", "Next: the Server Panel"), ("Ask-My-Model-Documentation.html#/problems", "Problems and fixes")],
    "Server Panel": [("Documentation/Setup-Guide.html", "Next: the visual"), ("Ask-My-Model-Documentation.html#/panel-tour", "The panel, page by page")], "visual": [("Documentation/User-Guide.html", "Next: the page for everyone who asks"), ("Ask-My-Model-Documentation.html#/format", "Every Format setting")], "": [("START-HERE.html", "All guides"), ("Ask-My-Model-Documentation.html", "The complete documentation"), ("Ask-My-Model-Documentation.html#/get-help", "What support needs")]}
def gfoot(title, client):
    return "Your question box in Power BI runs on your own server, with every person's own rights." if client else "The steps only. Why they are so, and what can go wrong, is in the documentation."
def gnext(title, rel, client):
    if client: return ""
    k = next((k for k in NEXT if k and k.lower() in title.lower()), ""); links = NEXT[k] + (NEXT[""][:1] if k else [])
    return '<div class="fc">' + "".join(f'<a href="{rel}{h}">{t}</a>' for h, t in links) + "</div>"
def frame(title, sub, intro, sections, foot, has, rel, client, name, ids=None):
    """One guide: (title, body) sections, everything already linked."""
    import docsite
    fine = lambda b: re.sub(r'(<div class="box (note|warn|stop|check)">)(<b>[^<]{3,24}?)\.?</b>', lambda m: m.group(1) + docsite.icon(m.group(2)) + m.group(3) + "</b>", b)
    side = ('<nav class="side" id="side" aria-label="In this guide">' + "".join(f'<a class="gs" href="#{x}"><i>{k}</i><span>{t}</span></a>' for k, (x, (t, _)) in enumerate(zip(ids, sections), 1)) + "</nav>") if has else '<nav class="side" id="side" hidden></nav>'
    toc = '<nav aria-label="In this guide"><b>In this guide</b><ol>' + "".join(f'<li><a href="#{x}">{t}</a></li>' for x, (t, _) in zip(ids, sections)) + "</ol></nav>\n" if has else ""
    body = "".join(f'<section><h2 id="{x}">' + (f'<span class="n">{i}</span>' if has else "") + f"{t}</h2>\n{docsite.breaks(blocks.inline(fine(questions.mark(b.replace("<wbr>", ""), title))))}</section>\n" for i, (x, (t, b)) in enumerate(zip(ids, sections), 1))
    links = "" if client else f'<nav class="go" aria-label="More"><a href="{rel}START-HERE.html">All guides</a><a href="{rel}Ask-My-Model-Documentation.html">Documentation</a></nav>'
    menu = '<button class="ib menu" type="button" aria-expanded="false" aria-controls="side" aria-label="Menu"' + ("" if has else " hidden") + '><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14"/></svg></button>'
    return (f'<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>{title}</title><link rel="icon" href="{LOGO}"><style media="print">{CSS}.top,.side,.shade,.tip,.skip,.box>.ic,.up{{display:none!important}}</style><style media="screen">{docsite.CSS}{GCSS}</style><style>{blocks.CSS}{questions.CSS}</style>{docsite.HEAD}</head>\n'
        f'<body id="top"><a class="skip" href="#main">Skip to the text</a><header class="top">{menu}<a class="home" href="#top"><img src="{LOGO}" alt="Back to the top"><span class="nm">Ask My Model</span><span class="lng t">{name}</span></a>{links}<span style="flex:1"></span>{docsite.SWITCH}</header><div class="bar"><img src="{LOGO}" alt=""><b>Ask My Model</b></div>\n'
        f'<div class="wrap g{"" if has else " solo"}">{side}<div class="shade"></div><main id="main" tabindex="-1"><article class="gd"><header><h1>{title}</h1><p class="sub">{sub}</p></header>\n<div class="intro">{fine(blocks.inline(intro))}</div>{toc}<div class="txt">{body}</div></article><footer class="foot"><div class="fb"><img src="{LOGO}" alt=""><div><b>Ask My Model</b>{gfoot(title, client)}</div></div>{gnext(title, rel, client)}<p class="fl">{foot}</p></footer></main></div><button class="up" type="button" hidden>Back to top</button><script>{blocks.JS}{GJS % docsite.SHELL}</script></body></html>\n')
def page(path, title, sub, intro, sections, foot, toc=True):
    rel_path = os.path.relpath(path, os.path.join(HERE, "..", "..")).replace("\\", "/"); rel = "../" * rel_path.count("/")
    client = rel_path.startswith("Documentation/") and "INTERNAL" not in rel_path; ids = _ids(sections); has = toc and len(sections) > 2
    up = lambda text, own="", kind="": link_up(text, ids, own, kind, rel, client)
    doc = frame(esc(title), sub, up(intro), [(t, up(b, x, _kind(t))) for x, (t, b) in zip(ids, sections)], up(foot), has, rel, client, "guide", ids)
    os.makedirs(os.path.dirname(path), exist_ok=True); open(path, "w", encoding="utf-8", newline="\n").write(doc); return path
def panel_guide(path):
    """The Server Panel's own guide (Build-Tools\\docs, goes into the panel's setup): its words stay, its frame is made again."""
    t = open(path, encoding="utf-8").read(); old = '<article class="gd">' not in t
    title = re.search(r"<h1>(.*?)</h1>", t, re.S).group(1); secs = re.findall(r'<section>\s*<h2 id="([^"]+)">(?:<span class="n">\d+</span>)?(.*?)</h2>(.*?)</section>', t, re.S); assert len(secs) > 15, len(secs)
    sub = re.search(r'</h1>\s*<p class="(?:muted|sub)">(.*?)</p>', t, re.S).group(1)
    clean = lambda b: re.sub(r'<button type="button" class="ci".*?</button>|(?<=">)<svg class="ic".*?</svg>', "", b, flags=re.S)
    rows = lambda b: re.sub(r"<table>", '<div class="tw"><table>', re.sub(r"</table>", "</table></div>", b)) if old else b
    doc = frame(title, sub, "", [(n, "\n" + rows(clean(b)).strip() + "\n") for _, n, b in secs], "Ask My Model Server Panel {{PACKAGE}}", True, "", True, "Server Panel guide", [k for k, _, _ in secs])
    open(path, "w", encoding="utf-8", newline="\n").write(doc); return path
