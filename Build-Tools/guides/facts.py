# Ask My Model documentation: what kind of page each topic is, what a how-to needs before it starts, and the short version of the long pages
# (29 Dec 2026). The model: the leading documentation sites separate how-to, explanation, reference and problem solving, name the
# prerequisites first, and say what is true at the end. Everything here must also stand in the topic itself: change both together.
SECTIONS = {"start": "Learn", "prepare": "Set up", "use": "Use and run", "dev": "Build and look up"}   # a label in the menu before this chapter
KINDS = {"overview": "Overview", "how": "How-to", "concept": "Explanation", "ref": "Reference", "fix": "Problem solving"}
KIND = {k: v for v, ks in {
    "overview": "overview what faq path new processes",
    "concept": "architecture question-life understanding knowledge embedding indexing searching plan-query data-flow security sec-access sec-risks sec-admin why promises proof models visual-choose tests history open proc-match",
    "ref": "sec-network sec-fail words needs panel-where panel-tour panel-windows box charts commands keys folders ref-server ref-settings ref-limits versions ref-actions api more all-settings format proc-find proc-terms proc-app proc-loading proc-visits proc-selling proc-delivery proc-returns proc-payments proc-closing proc-assets proc-merchandising proc-supervisor proc-approvals",
    "fix": "use-problems problems messages failures nobody some-people wrong-answer slow get-help",
    "how": "sec-check proc-change decisions collect prepare-kit entra tenant report-access server-login server-disk server-copy server-install server-manual server-zone address panel-install panel-first panel-people teach visual-get visual-import visual-connect visual-check golive handover sign-in ask answer daily logs backup restore server-lost ai-settings locked-out update change-address change-report remove run-local change release write-docs",
}.items() for k in ks.split()}
IT, ADM, OWN, DEV = "IT, with administrator rights on the server", "An Ask My Model admin", "The report's owner", "An administrator"
# topic: who, how long, what must be done before (topics), what is true afterwards.  "" = nothing to say
HOW = {
    "decisions": ("IT and the report's owner", "One meeting, together with the details form", "", "Server, address, visual and AI are chosen"),
    "collect": ("IT and the report's owner", "", "decisions", "A filled form, with a name for each job"),
    "prepare-kit": (DEV, "Half a day, with the reports' knowledge", "collect teach", "A kit that holds only this client's reports"),
    "entra": ("An Entra admin", "10 minutes", "", "Two IDs, which the installer asks for"),
    "tenant": ("A Power BI (Fabric) admin", "10 minutes. A change can take 15 more to arrive", "", "The box may load and may ask questions"),
    "report-access": (OWN + ", and IT for the settings file", "15 minutes", "server-install", "People open the report and get answers with their own rights"),
    "server-login": (IT, "", "needs", "You are signed in as an administrator, with your own account"),
    "server-disk": (IT, "", "server-login", "<code>/data</code> is a mountpoint"),
    "server-copy": (IT, "", "prepare-kit server-login", "The kit is on the server, checked and unpacked"),
    "server-install": (IT, "10 to 30 minutes, mostly downloads", "entra server-copy", "The AI service and the AI engine run on the server"),
    "server-manual": (IT, "", "entra server-copy", "Every part is installed and checked by itself"),
    "server-zone": (IT, "2 minutes", "server-install", "<i>Today</i> is today for your users"),
    "address": ("IT for a fixed address; an admin for a temporary one", "30 minutes, plus DNS", "server-install panel-first", "The server answers at one https address"),
    "panel-install": ("Everyone who looks after the server, on their own PC", "", "", "The panel is in the Start menu"),
    "panel-first": (ADM + ", with someone who can sign in to the server", "15 minutes, with the installation", "panel-install server-install", "The panel is connected, and asks for your password before a change"),
    "panel-people": (ADM + " and the new person", "10 minutes", "panel-first", "A second admin, and viewers who can only look"),
    "teach": (ADM + " in the panel; " + DEV[0].lower() + DEV[1:] + " for page names and business words", "", "entra panel-first", "The AI knows the report's figures, names and words"),
    "visual-get": (ADM, "A few seconds", "address visual-choose", "One <code>.pbiviz</code> file for your reports"),
    "visual-import": (OWN, "10 minutes a report, with the connection", "tenant visual-get", "The Ask My Model box stands on a page of the report"),
    "visual-connect": (OWN, "", "visual-import", "The box knows which report it answers from"),
    "visual-check": (OWN, "3 minutes", "visual-connect report-access", "One answer, the same as on the report's page"),
    "sec-check": ("Your IT or security team", "One meeting", "server-install address panel-people backup", "Every line is ticked, or somebody is named who does it"),
    "golive": (OWN + " and an admin", "30 minutes", "visual-check panel-people backup", "Every line is ticked, because you saw it work"),
    "handover": ("IT and the report's owner", "", "golive", "Everyone has the guide for their job"),
    "sign-in": ("Everyone who asks questions", "Once a day at most", "report-access", "You can ask"),
    "ask": ("Everyone who asks questions", "", "sign-in", ""),
    "answer": ("Everyone who asks questions", "", "ask", ""),
    "daily": (ADM + "; a viewer can look, too", "5 minutes a day", "panel-first", ""),
    "logs": (ADM + ", or IT at the server", "", "panel-first", "A log file to read or to send"),
    "backup": ("IT, once, for the nightly backup; an admin for a single one", "", "server-install", "A new backup every night, and a copy in another place"),
    "restore": (IT, "", "backup", "Settings, report knowledge and pinned questions are back"),
    "server-lost": (IT + ", and an admin with the panel", "Two to three hours, mostly downloads (an estimate)", "backup", "A new server answers, at the same address when it is a fixed one"),
    "ai-settings": (ADM, "", "panel-first models", "The server uses the AI and the limits you chose"),
    "locked-out": (IT, "", "", "An admin can work in the panel again"),
    "update": (ADM, "", "versions", "The new version runs. Settings, knowledge and pinned questions are kept"),
    "change-address": (ADM + " and the reports' owners", "", "address", "The server and every report use the new address"),
    "change-report": (OWN + ", with an admin", "", "teach", "The AI knows the changed report"),
    "remove": (IT + ", and the reports' owners", "", "backup", "Ask My Model is off, and no panel can connect"),
    "run-local": (DEV, "", "folders", "The service answers on this PC"),
    "change": (DEV, "", "run-local", "A change that is backed up, tested and reviewed"),
    "release": (DEV, "About 12 minutes, tests included", "change tests", "A new kit in the <code>Releases</code> folder"),
    "proc-change": (DEV + ", with someone who knows the process", "15 minutes, without the release", "proc-match folders", "The text is right, the tests pass, and it waits for the next kit"),
    "write-docs": ("Our team", "", "folders", "The documentation, the guides and the PDFs say the same"),
}
# the short version, for pages of more than about 800 words
SHORT = {
    "processes": ["Ask <i>how, why, who</i> or <i>what to do</i>: you get the steps. Ask with a period or a total: you get the number.", "Each part of the work has its own page, with what stops people and who can help.", "The texts are written by hand and shown word for word. No AI makes them up.", "The box explains and never does anything in AskMyModel."],
    "proc-match": ["Known wordings and lists are found without any search.", "Everything else is compared by meaning, with the processes and with ordinary questions about numbers.", "Certain: the text. Nearly: up to three buttons. Otherwise: a question for the report.", "A wording that isn't found can be added to the list. It comes with the next kit."],
    "understanding": ["Rules read the common forms. Only what they can't read goes to the AI.", "The AI gets the question and a short list of names. It never gets rows or results.", "It fills in a form. The program's code checks every part of it and writes the query.", "It still misreads some questions. The last part shows real ones."],
    "embedding": ["A second, small AI compares meanings, not letters. So <i>what ended in the bin</i> finds <i>Wastage Value</i>.", "It only finds candidates. The reading model chooses, and it never writes an answer.", "It runs on your own server, also when a cloud AI is in use.", "Without it everything still works, by words only."],
    "indexing": ["The index is made from names, descriptions and formulas. It holds no data.", "The service makes it by itself, and again only for what changed.", "A failed or damaged index repairs itself. Until then, words alone are searched.", "You never have to start it by hand."],
    "searching": ["Two searches run: by words and by meaning. Their results are put together.", "At most 8 figures (10 when none is named) and 8 lists go to the AI.", "What isn't on that list can't be chosen. So this step decides most.", "Your own words in the glossary help it most."],
    "promises": ["Numbers come from Power BI. Which number is shown can still be a misunderstanding.", "The AI never gets rows or results. It does get the words of the question.", "Power BI limits what a person sees, except for Admins, Members and Contributors of the workspace.", "Use the middle column of each table with a client."],
    "proof": ["66 of 100 questions that nobody had prepared for were answered right, 16 wrong.", "All attempts to get past the signatures ended as they must. Not every change needs one.", "A lost server was made again from one backup, on practice folders.", "Still missing: a real Windows Server, and the measured check with your own people."],
    "models": ["Two models run on your server: one reads questions, one searches by meaning.", "New servers start with <code>qwen3:4b-instruct</code>. Business use is allowed (Apache 2.0).", "", "A cloud AI is faster, but the question's words leave the server."],
    "panel-tour": ["<b>Home</b> says in one sentence how the server is, and what there is to do.", "The rings on Home compare Ask My Model (teal) with the rest of the server (violet).", "Click a row or a ring: its details open on the right.", "A red light on <b>Home</b> shows the part that doesn't work.", "A viewer sees the same pages, without the buttons that change something."],
}
