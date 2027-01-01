# Ask My Model guides: commands and code. One place for the documentation and for every guide (29 Dec 2026).
# A block says what it is (Bash, PowerShell, DAX, JSON, a settings file, a log, text). Every command is one row with its own copy button; a
# comment is never copied. Copying a whole block is offered only when that is right: not when it has choices or steps (a comment in between),
# and not when a command waits for the reader (an editor, a password, a sign-in): what follows would run too early, or be typed into it.
import html, re

NAMES = {"bash": "Bash", "ps": "PowerShell", "dax": "DAX", "json": "JSON", "env": "Settings file (.env)", "log": "Log", "text": "Text"}
PROMPT = {"bash": "$", "ps": "PS>"}
WAITS = re.compile(r"\bnano\b|^less\b|^notepad\b|Read-Host|^az login|\badduser\b|^ssh \S*[@<]|^ssh -i")
HOLE = r"<[A-Za-z][^<>\n]{1,60}>"
# a command inside a sentence or a table gets a small copy button when it is a whole command (no "...", no choice of words)
WHOLE = re.compile(r"^(?:sudo|journalctl|systemctl|winget|ollama|node|python|bash|npx|ssh|askmymodel-admin|powershell|(?:Get|Set|Restart|Start|Stop|Test|Invoke)-[A-Z]\w+|[A-Z]:\\\S+\.(?:cmd|exe)) \S")
ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="7" y="7" width="9.500" height="9.500" rx="1.800"/><path d="M13 7V5.300A1.800 1.800 0 0 0 11.200 3.500H5.300A1.800 1.800 0 0 0 3.500 5.300v5.900A1.800 1.800 0 0 0 5.300 13H7"/></svg>'

esc = lambda t: html.escape(t, quote=False)
RULES = {  # the first that fits wins: c comment, s text in quotes, f option, v variable, k command or keyword, n number
    "bash": [("c", r"^\s*#.*$"), ("s", r"'[^'\n]*'|\"[^\"\n]*\""), ("v", r"\$\w+|^[A-Z][A-Z0-9_]+(?==)|(?<=sudo )[A-Z][A-Z0-9_]+(?==)"), ("f", r"(?<=\s)--?[A-Za-z][\w-]*"), ("k", r"^(?:sudo )?[\w./~-]+(?=\s|$)|(?<=\| )(?:sudo )?[\w-]+|(?<=&& )[\w-]+")],
    "ps": [("c", r"^\s*#.*$"), ("s", r"'[^'\n]*'|\"[^\"\n]*\""), ("v", r"\$[A-Za-z_][\w:]*"), ("k", r"\b[A-Z][a-z]+-[A-Z]\w+|^\s*(?:foreach|cd|node|az|ssh|scp|tar|ollama|python|powershell|notepad|schtasks|[A-Z]:\\\S+\.(?:cmd|exe))(?=\s|$)"), ("f", r"(?<=\s)--?[A-Za-z][\w-]*|(?<=\s)/[A-Z]{2,}\b")],
    "dax": [("s", r"\"[^\"\n]*\""), ("v", r"'[^'\n]+'\[[^\]\n]+\]|\[[^\]\n]+\]"), ("k", r"\b(?:EVALUATE|ORDER BY|ASC|DESC)\b|\b[A-Z][A-Z.]+(?=\()"), ("n", r"\b\d+\b")],
    "json": [("k", r"\"[^\"\n]*\"(?=\s*:)"), ("s", r"\"[^\"\n]*\""), ("n", r"\b\d+\b")],
    "env": [("c", r"^\s*#.*$"), ("k", r"^[A-Z][A-Z0-9_]*(?==)")],
    "log": [("k", r"\b\w+(?==)"), ("s", r"\"(?:\\.|[^\"\\\n])*\"")],
    "text": []}

def holes(t):
    """Escaped text; what the reader must fill in is marked."""
    return "".join(f"<var>{esc(x)}</var>" if re.fullmatch(HOLE, x) else esc(x) for x in re.split(f"({HOLE})", t))

def colour(t, lang):
    rx = re.compile("|".join([f"(?P<h>{HOLE})"] * (lang in ("bash", "ps", "env")) + [f"(?P<{k}>{r})" for k, r in RULES[lang]]) or r"(?!)", re.M); out, at = [], 0
    for m in rx.finditer(t):
        out.append(esc(t[at:m.start()])); at = m.end(); k = m.lastgroup
        out.append(f"<var>{esc(m.group(0))}</var>" if k == "h" else f'<span class="k-{k}">{holes(m.group(0)) if lang != "json" else esc(m.group(0))}</span>')
    return "".join(out) + esc(t[at:])

def kind(where, text):
    if "settings file" in where: return "env"
    if "DAX" in where: return "dax"
    if where.startswith("Log"): return "log"
    if "Git Bash" in where or "Linux" in where: return "bash"
    if "PowerShell" in where: return "ps"
    raise ValueError(f"say what kind of code this is: {where}")

def rows(text, lang):
    """The commands of a block: a comment is a row of its own; what belongs together (open brackets, a pipe at the end) stays together."""
    if lang not in PROMPT: return [("x", text)]
    out, open_ = [], ""
    for line in text.split("\n"):
        if not open_ and not line.strip(): out.append(("", "")); continue
        if not open_ and line.lstrip().startswith("#"): out.append(("c", line)); continue
        open_ += ("\n" if open_ else "") + line; bare = re.sub(r"'[^'\n]*'|\"[^\"\n]*\"", "", open_)
        if bare.count("{") > bare.count("}") or bare.rstrip().endswith(("|", "\\", ",")): continue
        out.append(("x", open_)); open_ = ""
    assert not open_, open_
    return out

def block(where, text, lang=None):
    lang = lang or kind(where, text); text = text.strip("\n").rstrip(); rs = rows(text, lang); do = [t for k, t in rs if k == "x"]
    single = len(do) > 1 and (any(k == "c" for k, _ in rs) or any(WAITS.search(t) for t in do))
    head = '<span class="one1">Copy one at a time</span>' if single else f'<button type="button" onclick="cp(this)">{ICON}{"Copy all" if len(do) > 1 else "Copy"}</button>'
    body = ""
    for k, t in rs:
        if not k: body += '<span class="ln gap"></span>\n'
        else: body += f'<span class="ln{" note" if k == "c" else ""}"' + (f' data-p="{PROMPT[lang]}"' if k == "x" and lang in PROMPT else "") + f'><span class="tx">{colour(t, lang)}</span>' + (f'<button type="button" class="c1" onclick="cp(this)" aria-label="Copy this command" title="Copy this command">{ICON}</button>' if k == "x" and len(do) > 1 else "") + "</span>\n"
    return f'<div class="cmd l-{lang}"><div class="where"><span class="lt">{NAMES[lang]}</span><span class="wh">{where}</span>{head}</div><pre>{body}</pre></div>\n'

def inline(page):
    """A small copy button behind each whole command in a sentence or a table."""
    parts = re.split(r"(<pre>.*?</pre>)", page, flags=re.S)
    def one(m):
        t = html.unescape(re.sub(r"<[^>]+>", "", m.group(2)))
        return m.group(0) + (f'<button type="button" class="ci" onclick="cp(this)" aria-label="Copy this command" title="Copy this command">{ICON}</button>' if WHOLE.match(t) and "..." not in t and "|" not in t else "")
    return "".join(x if x.startswith("<pre>") else re.sub(r"(<code[^>]*>)(.*?)(</code>)", one, x, flags=re.S) for x in parts)

def dax(t):
    """A short query of the program, written over lines. Only spaces change."""
    return re.sub(r" ORDER BY ", "\nORDER BY ", re.sub(r"^EVALUATE SUMMARIZECOLUMNS\((.*)\) ORDER BY", lambda m: "EVALUATE\nSUMMARIZECOLUMNS(\n  " + re.sub(r', (?="__m)', ",\n  ", m.group(1)) + ") ORDER BY", t))

CSS = """
@keyframes tick{from{stroke-dashoffset:22}}@keyframes word{from{opacity:0}}
.cmd pre{white-space:normal}.ln{display:flex;align-items:flex-start;gap:10px;position:relative}.ln .tx{flex:1;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere}.ln.gap{height:.8em}
.where{gap:12px}.where .lt{flex:none;font-weight:600}.where .wh{flex:1;min-width:0}.where button,.one1{flex:none}.cmd svg,.ci svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.500;stroke-linecap:round;flex:none}
.said{position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:60;max-width:min(560px,92vw);background:#1b3561;color:#fff;font-size:14.5px;line-height:1.4;padding:10px 16px;border-radius:8px;box-shadow:0 6px 24px rgba(4,28,68,.4)}.said.quiet{opacity:0;transform:translate(-50%,10px);pointer-events:none}.said b{color:#7be3cf;font-weight:600}
@media screen{.cmd{border:0!important;border-radius:8px;background:var(--cb);color:var(--cf);margin:18px 0}.cmd .where{background:var(--ch);color:#c0d0e8;font-size:13px;font-weight:400;padding:5px 7px 5px 16px;min-height:38px}.where .lt{color:#fff}.where .wh{color:#a9bddb}
.cmd .where button{display:inline-flex;align-items:center;gap:7px;background:none;border:0;border-radius:5px;color:#eae8fb;font:inherit;padding:5px 9px;cursor:pointer}.cmd .where button:hover,.c1:hover{background:rgba(255,255,255,.14)}.one1{color:#7be3cf;padding:0 9px}
.cmd pre{background:none;padding:11px 7px 12px 16px;font:13.5px/1.6 Consolas,"Cascadia Mono",monospace;margin:0}.ln{padding:2px 0}.ln[data-p]:before{content:attr(data-p);color:#7f9ac4;flex:none;user-select:none}.ln.note{color:#93b98f;padding-top:5px}.ln:not([data-p]){padding-right:9px}
.c1{flex:none;display:grid;place-items:center;width:28px;height:24px;border:0;border-radius:5px;background:none;color:#a9bddb;cursor:pointer;padding:0}.c1:hover,.c1:focus-visible{color:#fff}.cmd button:focus-visible{outline:2px solid #14b8a6;outline-offset:1px}.cmd var{color:#7be3cf;font-style:normal;font-weight:600}
.cmd .where button.done,.c1.done,.c1.done:hover{color:#8be0a0}.done svg{stroke-width:2.200}.c1,.ci{position:relative}.c1.done:before,.ci.done:before{content:"Copied";position:absolute;top:50%;transform:translateY(-50%);font:600 12.5px/1 "Segoe UI",system-ui,sans-serif;padding:5px 8px;border-radius:5px;white-space:nowrap;z-index:3}.c1.done:before{right:calc(100% + 2px);background:#0d1b36;color:#8be0a0}.ci.done,.ci.done:hover{color:#107c10}.ci.done:before{left:calc(100% + 1px);background:#e9f5e9;color:#0f6b0f}[data-theme=dark] .ci.done,[data-theme=dark] .ci.done:hover{color:#7bd07b}[data-theme=dark] .ci.done:before{background:#16332a;color:#8be0a0}@media (prefers-reduced-motion:no-preference){.said{transition:opacity .180s cubic-bezier(0,0,.2,1),transform .180s cubic-bezier(0,0,.2,1)}.said.quiet{transition-duration:.110s}.done svg path{stroke-dasharray:22;animation:tick .240s cubic-bezier(0,0,.2,1) both}.c1.done:before,.ci.done:before{animation:word .160s cubic-bezier(0,0,.2,1)}.cmd button,.ci{transition:background-color .120s,color .120s,transform .080s}.cmd button:active,.ci:active{transform:scale(.94)}}.k-c{color:#93b98f}.k-s{color:#a5d6a7}.k-f{color:#b9c9e4}.k-v{color:#9fd0ff}.k-k{color:#7fb8ff}.k-n{color:#f3c98b}
.ci{display:inline-grid;place-items:center;vertical-align:-5px;width:26px;height:24px;margin-left:3px;border:0;border-radius:5px;background:none;color:#56637a;cursor:pointer;padding:0}.ci:hover,.ci:focus-visible{background:rgba(120,140,170,.2);color:#4c3fd6}[data-theme=dark] .ci{color:#aab6c8}[data-theme=dark] .ci:hover{color:#b9b2ff}}
@media screen and (pointer:coarse){.c1{width:38px;height:34px}.ci{width:34px;height:32px;vertical-align:-10px}.cmd .where button{padding:9px 11px}}
@media screen and (max-width:640px){.where .wh{font-size:12px;line-height:1.3}.cmd pre{padding-left:12px}.cmd .where{padding-left:12px}}
@media print{.c1,.ci,.said,.one1,.where button{display:none!important}.ln{padding:1px 0}.ln.note,.k-c{color:#4b6a47}.where .lt:after{content:" \\00b7 "}.where{justify-content:flex-start!important;gap:4px}}
"""
JS = r"""
// Copy: the button turns into a tick with the word "Copied" and is ready again after 1.5 seconds. What the reader must fill in is named in a note below
(function(){var said=document.createElement('div'),st=0,TICK='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 10.500l4 4 8-9"/></svg>';said.className='said quiet';said.setAttribute('role','status');document.body.appendChild(said);
function tell(t,open,show){said.textContent=t;if(open.length){said.textContent='Replace what is teal before you run it: ';var b=document.createElement('b');b.textContent=open.join(', ');said.appendChild(b)}said.classList.toggle('quiet',!show&&!open.length);clearTimeout(st);st=setTimeout(function(){said.classList.add('quiet');st=setTimeout(function(){said.textContent=''},200)},open.length||show?6000:1500)}
function done(b){if(!b._h)b._h=b.innerHTML;b.innerHTML=TICK+(/\S/.test(b.textContent)||b._w?'Copied':'');if(/\S/.test(b.textContent))b._w=1;b.classList.add('done');clearTimeout(b._t);b._t=setTimeout(function(){b.innerHTML=b._h;b.classList.remove('done');b._h='';b._w=0},1500)}
window.cp=function(b){var row=b.closest('.ln'),box=b.closest('.cmd'),src=b.classList.contains('ci')?[b.previousElementSibling]:row?[row.querySelector('.tx')]:[].map.call(box.querySelectorAll('.ln:not(.note):not(.gap) .tx'),function(x){return x});
var t=src.map(function(x){return x.textContent}).join('\n'),open=[];(t.match(/<[A-Za-z][^<>\n]{1,60}>/g)||[]).forEach(function(x){if(open.indexOf(x)<0)open.push(x)});if(box&&/l-(json|text|dax|log)/.test(box.className))open=[];
function ok(){done(b);tell('Copied',open)}
// at once, in the click itself: this works for a file on the PC and on every web address
var a=document.createElement('textarea');a.value=t;a.setAttribute('readonly','');a.style.cssText='position:fixed;top:0;left:0;opacity:0';document.body.appendChild(a);a.select();a.setSelectionRange(0,t.length);var y=false;try{y=document.execCommand('copy')}catch(e){}a.remove();b.focus({preventScroll:true});if(y)return ok();
var no=function(){tell('This browser did not allow copying. Select the text and press Ctrl+C.',[],true)};if(navigator.clipboard)navigator.clipboard.writeText(t).then(ok,no);else no()}})();
"""
