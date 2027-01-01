# Builds every Ask My Model setup guide into its own product folder.   python build-guides.py [--pdf]
# Versions, the AI engine's version and Node.js are read from the source, so run it again after a release.
# --pdf also makes the PDFs of Documentation (with Microsoft Edge).
import sys, subprocess, datetime, tempfile, shutil
from parts import *
D = datetime.date.today().strftime("%d %B %Y").lstrip("0")
F = lambda x: os.path.join(ROOT, *x.split("/"))
SUB = lambda t: f"{t} · Server kit {KIT} · Server Panel {PANEL} · {D}"
FOOT = f"Describes server kit {KIT} and Server Panel {PANEL}, {D}. Never put the settings file, a token or a password into a message."
CF = f"Ask My Model · server kit {KIT} · Server Panel {PANEL} · {D}. Never send anyone the server's settings file, the tunnel token or a password: nobody needs them."
where = "Placeholders like <var>&lt;server address&gt;</var> are yours to fill in, without the &lt; and &gt;. The bar above each command says where to run it."
A = "<span class=\"way auto\"><b>Automatic</b></span>"; M = "<span class=\"way man\"><b>Manual</b></span>"
made = []
def out(path, *a, **k): made.append(page(F(path), *a, **k))

# ---- 2 server kits
steps_l = flow(("Sign in", "PuTTY or ssh"), ("Data disk", "/data ready"), ("Install", "one command"), ("Panel", "first admin"), ("Address", "https for Power BI"), ("People", "added in the panel"))
out("Server-Kit/SETUP-GUIDE-Linux.html", "Set up Ask My Model on a Linux server", SUB("From the first sign-in to a working server"),
    p("For the person who can administer the server. " + where) + p(f"{A} The installer does the work with one command. {M} Every part can also be done by hand; that has its own section.") + steps_l,
    [lx_need(), lx_login(), lx_data(), lx_copy(False), lx_install(), panel_first(False, "linux"), address("linux"), zone(False), lx_day(), restore(False), lx_update(False), lx_manual(), licence(), trouble("linux")], FOOT)
out("Server-Kit/SETUP-GUIDE-Windows.html", "Set up Ask My Model on a Windows server", SUB("From the first sign-in to a working server"),
    p("For the person who can administer the server. " + where) + p(f"{A} The installer does the work with one command. {M} Every part can also be done by hand; that has its own section.") + flow(("Sign in", "Remote Desktop"), ("Install", "one command"), ("Panel", "first admin"), ("Address", "https for Power BI"), ("People", "added in the panel")),
    [win_need(), win_login(), win_install(False), panel_first(False, "windows"), address("windows"), zone(True), win_day(), restore(True), win_update(), win_manual(), licence(), trouble("windows")], FOOT)

# ---- 3 panel
out("Server-Panel/SETUP-GUIDE.html", "Set up the Ask My Model Server Panel", SUB("Install, connect, add people"),
    p("The panel works the same for Linux and Windows servers. The server must be installed first: [[server-install|Install Ask My Model]]. Every page of the panel is explained in <a href=\"Releases/Server-Panel-Guide.html\">Server-Panel-Guide.html</a>."),
    [panel_install(False), panel_first(False), panel_people(), panel_daily(), panel_lost(), trouble()], FOOT)

# ---- 9 client setup
who = sec("Who does what",
    table(["Step", "Who", "Time"], ["Register the app in Microsoft Entra", "Entra admin", "10 minutes"], ["Power BI settings", "Power BI / Fabric admin", "10 minutes"], ["Prepare and install the server", "IT", "1 hour, mostly downloads"], ["The web address", "IT", "30 minutes, plus DNS"], ["Server Panel and first admin", "Ask My Model admin", "15 minutes"], ["The box in the reports", "Report owner", "10 minutes for each report"], ["Access for people, test, go live", "Report owner and admin", "30 minutes"]),
    p("The kit holds the <b>server kit</b> for your kind of server, the <b>Server Panel</b> setup file and these guides. Fill in the <b>Setup details form</b> first: it collects everything the steps ask for."),
    h3("How a question travels"), flow(("Your user", "asks in the Power BI report"), ("Your server", "the AI reads what is asked"), ("Power BI", "gives the numbers, as that user"), ("Your user", "sees the answer")),
    p("With the AI on your own server, no question goes to an outside AI company. The AI gets the words of the question and the report's structure (names and descriptions), not its rows or results. Microsoft runs the sign-in and the query, as for the report itself. With a Cloudflare address, the traffic passes through Cloudflare's network."))
store = sec("Security and what is kept",
    table(["Topic", "How it works"], ["Data access", "Every question runs as the person who asks. Power BI applies that person's permissions and row-level security, as in the report. It doesn't limit Admins, Members and Contributors of the workspace"], ["Passwords", "Ask My Model never sees one. People sign in at Microsoft"], ["The server", "The AI and the service listen only inside the server (127.0.0.1)"], ["The panel", "Each person has their own key, limited to fixed actions. The panel asks for an approval password before a change, and changes are recorded"], ["Kept on the server", "Settings and secret keys, report structure, questions people pin, usage counts per person, logs with sign-in names but no question text"], ["Kept in Power BI", "Nothing"]))
support = sec("Get help",
    ul("What happened and when, with a screenshot.", "From the panel: <b>Activity &gt; Logs &gt; Save...</b>", "For a new or changed report: its name, and whether its knowledge was updated in the panel."),
    note("Never send the settings file, the tunnel token, an API key or a password. Nobody needs them to help you.", "stop"))
def both(title, a, b, la="Linux server", lb="Windows server"): return sec(title, h3(la) + a[1], h3(lb) + b[1])
shift = lambda s, pre: (pre + s[0][0].lower() + s[0][1:], s[1])
C = "Documentation/"
out(C + "Setup-Guide.html", "Ask My Model: setup guide", SUB("Everything from the first step to go-live"),
    p("Ask My Model adds a question box to your Power BI reports. People type a question in plain words and get the answer from the report's own data. This guide sets it up on your own server. " + where) + p("Choose <b>Linux or Windows</b> for the server and skip the other one. Steps marked " + A + " are the quick way; " + M + " is the same by hand."),
    [who, entra(), tenant(), shift(lx_need(), "Linux server: "), shift(lx_login(), "Linux server: "), shift(lx_data(), "Linux server: "), shift(lx_copy(True), "Linux server: "), shift(lx_install(), "Linux server: "), shift(win_need(), "Windows server: "), shift(win_login(), "Windows server: "), shift(win_install(True), "Windows server: "),
     panel_install(True), panel_first(True), address("both", True), panel_people(), reportusers(), *visual(True), licence(), golive(), panel_daily(False), shift(zone(False), "Linux server: "), shift(zone(True), "Windows server: "), shift(lx_day(), "Linux server: "), shift(win_day(), "Windows server: "), shift(restore(False), "Linux server: "), shift(restore(True), "Windows server: "), shift(lx_update(True), "Linux server: "), shift(win_update(), "Windows server: "), panel_lost(), trouble(), store, support, shift(lx_manual(), "Linux server: "), shift(win_manual(), "Windows server: ")], CF)
out(C + "User-Guide.html", "Ask My Model: ask your report a question", "For everyone who uses the reports. Nothing to install.", p("Look for the Ask My Model box on a report page. You ask in your own words; it answers with a number, a list or a chart from the same report."), ask(), "Questions about access: your report's owner. Questions about Ask My Model: your Ask My Model admin.", toc=False)
f = lambda *r: '<div class="fill fill2">' + table(["What", "Your answer"], *[[x, ""] for x in r]) + "</div>"
out(C + "Setup-Details-Form.html", "Ask My Model: setup details form", "Fill this in before the setup starts. Print it, or open the PDF and fill it in by hand.",
    note("Write <b>no passwords, keys or tokens</b> on this form. The two IDs are not secret.", "stop"),
    [sec("Company and people", f("Company", "Project contact (name, e-mail, phone)", "Entra admin", "Power BI / Fabric admin", "Server / network admin (IT)", "Ask My Model admin 1 (uses the panel)", "Ask My Model admin 2 (always have two)", "Panel viewers (watch only)")),
     sec("Microsoft", f("Application (client) ID", "Directory (tenant) ID", "Admin consent granted? (yes / no, date)", "Four Power BI settings checked? (yes / no, date)", "Is the code sign-in blocked by Conditional Access? Who makes the exception?")),
     sec("Server", f("Linux (Ubuntu 24.04) or Windows (which version)?", "Where: cloud, office", "Address (name or IP)", "CPU cores / memory / free disk", "Who can sign in as administrator", "Office public IP addresses for the panel (SSH)", "Outgoing internet allowed? Any proxy?")),
     sec("Web address", f("Temporary, Cloudflare, or own web server", "The address, for example https://ai.company.com", "Who manages the DNS", "Who manages the certificate and when it ends (own web server)")),
     sec("Reports", '<div class="fill">' + table(["Report", "Workspace", "Report link", "Users come by role, share or app?", "Row-level security?"], *[["&nbsp;", "", "", "", ""]] * 5) + "</div>"),
     sec("Decisions", f("Which visual: address built in, or typed", "Which AI: the local model, or a cloud AI with your own key", "Who asks first (a small group)", "Go-live date"))], CF, toc=False)
import architecture
out(C + "Architecture-and-Security.html", "Ask My Model: architecture and security", f"For IT, security and architecture teams. Kit {KIT}, Server Panel {PANEL}, {D}",
    p("How Ask My Model is built, where your data goes, and what protects it. The limits in this document are read from the program itself. What is not proven is said openly, near the end."), architecture.doc(KIT, PANEL, D), CF)
import pc_guide; pc_guide.make(out, D)
# ---- start here
card = lambda href, t, d: f'<a href="{href}"><b>{t}</b>{d}</a>'
out("START-HERE.html", "Ask My Model: start here", SUB("Where to begin"),
    p("Ask My Model is a question box inside a Power BI report. People type a question in plain words and get the answer from the report's own data. Unpack this kit to <code>C:\\AskMyModel</code>: the commands in the guides use that folder."),
    [sec("1. Choose where it runs", '<div class="cards">' + card("Server-Kit/SETUP-GUIDE-Linux.html", "On a Linux server", "Ubuntu 24.04. For daily use by a team") + card("Server-Kit/SETUP-GUIDE-Windows.html", "On a Windows server", "Windows Server 2019 or newer, or a Windows PC that is always on") + card("PC-Kit/PC-Guide.html", "On a Windows PC", "Without a server: to try it out, for demonstrations, for a small group") + "</div>"),
     sec("2. Follow the guides", '<div class="cards">' + card("Documentation/Setup-Details-Form.html", "Setup details form", "What to decide and collect first (also as PDF)") + card("Documentation/Architecture-and-Security.html", "Architecture and security", "For IT and security: drawings, data, sign-in, risks (also as PDF)") + card("Documentation/Setup-Guide.html", "Setup guide", "The whole setup in one document (also as PDF)") + card("Server-Panel/SETUP-GUIDE.html", "Server Panel", "The Windows program to look after the server") + card("Documentation/User-Guide.html", "User guide", "For everyone who asks questions (also as PDF)") + "</div>"),
     sec("3. Look something up", '<div class="cards">' + card("Ask-My-Model-Documentation.html", "Complete documentation", "Every topic with a menu and a search (also as PDF)") + "</div>"),
     sec("What is in this kit", table(["Folder", "What is in it"], ["<code>Server-Kit</code>", "The server programs, one file for Linux and one for Windows, each with its checksum"], ["<code>Server-Panel</code>", "The setup of the Server Panel, for the administrators' PCs"], ["<code>Visual</code>", "The two Power BI visuals: server address typed in the report, or built in"], ["<code>PC-Kit</code>", "One setup for a Windows PC without a server"], ["<code>Documentation</code>", "The guides as web pages and as PDF"]))],
    "Every file has a checksum in <code>SHA256SUMS.txt</code>.", toc=False)
# ---- the complete internal documentation (one page, topics on the left)
import docs_content, gl
gl.panel_guide(F("Build-Tools/docs/Server-Panel-Guide.html"))
DOC = "Ask-My-Model-Documentation"
doc_path, n_topics, n_groups = docs_content.make(F(DOC + ".html"), D); made.append(doc_path)
def smaller(f):   # (its 100 pictures: 21 MB down to 10; without PyMuPDF it stays as it is)
    try:
        import pymupdf
        d = pymupdf.open(f); d.rewrite_images(dpi_threshold=None, quality=86); d.save(f + ".tmp", garbage=3, deflate=True); d.close(); os.replace(f + ".tmp", f)
    except Exception as e: print("the PDF was not made smaller:", e)
import questions; questions.finish(os.path.dirname(os.path.abspath(__file__)))
import links_land; links_land.check(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "Ask-My-Model-Documentation.html"))
if "--pdf" in sys.argv:
    # (Edge, and Chrome when Edge can't: on 31 Dec 2026 Edge 159 crashed whenever it ran without a window; always an empty profile of its own)
    browsers = [e for e in (r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Google\Chrome\Application\chrome.exe") if os.path.exists(e)]; assert browsers, "no browser to make the PDFs"
    for n in (C + "Setup-Guide", C + "User-Guide", C + "Setup-Details-Form", C + "Architecture-and-Security", DOC):
        src, dst = F(n + ".html"), F(n + ".pdf"); new = os.path.join(tempfile.mkdtemp(), "new.pdf")     # (the old PDF stays until the new one is there)
        if n == DOC:   # (links inside a PDF need other targets than on the page)
            tmp = src + ".print.html"; open(tmp, "w", encoding="utf-8").write(docs_content.for_pdf(open(src, encoding="utf-8").read(), docs_content.FIRST)); src = tmp
        for exe in list(browsers):
            prof = tempfile.mkdtemp()
            subprocess.run([exe, "--headless=new", "--disable-gpu", f"--user-data-dir={prof}", "--no-pdf-header-footer", f"--print-to-pdf={new}", "file:///" + src.replace("\\", "/")], timeout=120, capture_output=True)
            shutil.rmtree(prof, ignore_errors=True)
            if os.path.exists(new): break
            browsers.remove(exe); browsers.append(exe)     # (the one that worked comes first for the next file)
        if n == DOC: os.remove(tmp)
        if not os.path.exists(new): sys.exit("no PDF: " + n)
        shutil.move(new, dst)
        if n == DOC: smaller(dst)
        made.append(dst)
print("\n".join(f"{os.path.getsize(m)//1024:6} KB  {os.path.relpath(m, ROOT)}" for m in made))
