# Ask My Model documentation: the picture topics (the question box and the Server Panel, state by state). The pictures are real: the visual's own
# code in a browser (Build-Tools\tools\visual-test) and the panel's own windows (Build-Tools\tools\panel-pictures), on made-up numbers.
import base64, html, os, re
from gl import MARK, p, h3, ul, ol, table, note
from docsite import tabs
from steps import step
HERE = os.path.dirname(os.path.abspath(__file__))
USED = set()

def pic(name, title, text="", w=560):
    f = os.path.join(HERE, "img", "doc", name + ".webp"); own = "" if name in USED else f' id="{name}"'; USED.add(name)
    b = base64.b64encode(open(f, "rb").read()).decode()
    alt = html.escape(re.sub(r"<[^>]+>", "", MARK.sub(r"\2", title + ". " + text)), quote=True)
    return f'<figure class="shot{" wide" if w >= 800 else ""}"{own} style="max-width:{w}px"><img alt="{alt}" tabindex="0" role="button" src="data:image/webp;base64,{b}"><figcaption><b>{title}</b>{(" " + text) if text else ""}</figcaption></figure>\n'
def two(*x): return '<div class="shots">' + "".join(x) + "</div>\n"
MADE = note("The pictures are taken from the real program. The names and numbers in them are invented. Click a picture to see it larger.")

def box_tour():
    return (step("u-box", "The question box, signed in and ready.",
            ["<b>All data</b>", "The period for every answer: all data, the latest month, quarter or year, or your own dates"], ["<b>What changed</b>", "A summary: the main figures now against the period before, with the biggest rises and falls"],
            ["<b>Bookmark</b>", "Your pinned questions and your recent ones"], ["<b>The dot</b>", "Green: ready. Orange: not ready yet, or not signed in. Red: the server can't be reached. Point at it to read why"], ["<b>Pencil</b>", "New chat: empties the box and starts fresh"], ["<b>Your initials</b>", "Who is signed in, and [[sign-in/at-signout|<b>Sign out</b>]]"],
            ["<b>Suggestions</b>", "Ready questions, to click"], ["<b>The question line</b>", "Type here. <b>Enter</b> sends, <b>Shift+Enter</b> makes a new line"], ["<b>The send button</b>", "Sends the question. While it works, <b>Stop</b> stands here"], head=("What", "What it does")) +
        h3("Choose a period for all answers") + step("u-period", "The menu of the period.", ["<b>All data</b>", "Click it to open the menu"], ["<b>Latest month, quarter or year</b>", "Click one: your last question is asked again for it. The dates stand beside it"], ["<b>Custom range...</b>", "Your own dates: choose From and To, then <b>Apply</b>"], w=640) +
        h3("Keep a question you need often") + step("u-pin", "1. Pin it.", ["<b>The pin</b>", "Click it above an answer. It says <b>Pinned</b>"], w=700) +
        step("u-saved", "2. Ask it again later.", ["<b>Bookmark</b>", "Click it at the top"], ["<b>Pinned</b>", "Click the question to ask it again. <b>Unpin</b> takes it away"], ["<b>Recent</b>", "Your last questions, to ask again"], w=640) +
        h3("More to see") + two(pic("v-suggestions", "The light bulb.", "After the first question it stands in the question line: the ready questions, at any time."), pic("v-size-460", "In a small box.", "Words give way to icons. Nothing is lost.")) +
        h3("For people who need strong contrast") + p("With a high-contrast theme, the box uses the theme's own colours, and shares are shown as bars, so nothing has to be told apart by colour.") + pic("v-contrast", "High contrast.", "", 560) + MADE)

def sign_in_pictures():
    return h3("What else you may see") + two(pic("v-signin-expired", "The code was not used in time.", "Start again: you get a new one."), pic("v-signed-out", "Signed out.", "Your answers are gone from the screen."))

def answers():
    return (p("The box chooses the form that fits the answer. You can also ask for one: add <b>as a table</b>, <b>as a donut</b>, <b>as a line chart</b>.") + MADE +
        h3("Change how it is shown") + step("u-list", "Chart or list.", ["<b>Chart, List</b>", "Click the other one: the same numbers, shown differently"], ["<b>The arrows</b>", "A long list has pages. They turn them"], w=700) +
        h3("Drill down into one part") + step("u-drill", "One customer of the list.", ["<b>A bar</b>", "Click it. This works when the line <b>Select a customer to drill down</b> stands below the chart"], ["<b>by month, by area, by category</b>", "Click how you want to split it: you get a new answer for this customer only"], w=700) +
        h3("One number") + two(pic("v-a-kpi", "A single figure.", "<i>total sales this month</i>"), pic("v-a-gauge", "A gauge.", "<i>wastage % as gauge</i>")) +
        h3("A split or a list") + two(pic("v-a-bar", "A few parts: a donut.", "<i>sales by area</i>"), pic("v-drill", "Many parts: bars.", "<i>top 10 customers by sales</i>. Select a bar to drill down."),
            pic("v-a-list", "A table.", "<i>sales by salesman as a table</i>. The arrows turn the pages."), pic("v-a-nosales", "What is missing.", "<i>which customers have no sales</i>")) +
        h3("Over time") + two(pic("v-a-line", "A line.", "<i>sales trend by month</i>"), pic("v-a-area", "An area.", "<i>sales by month as an area chart</i>. The last month is dashed: it is not complete yet."), pic("v-line-per-year", "A line for each year.", "<i>sales by year and month</i>"), pic("v-running-stacked", "Months split by a list.", "<i>sales by year and month by area in column chart</i>"), pic("v-a-column", "Stacked columns.", "<i>sales by area by month</i>"), pic("v-a-ribbon", "Ribbons: who leads each month.", "<i>sales by area by month as a ribbon chart</i>")) +
        h3("Comparing") + two(pic("v-a-compare", "Two periods.", "<i>sales this year vs last year</i>. Both stop at the same day."), pic("v-a-diverging", "Rises and falls.", "<i>sales growth by area</i>"), pic("v-two-directions", "One up, the other down.", "<i>items where sales value grew but volume fell</i>"), pic("v-two-directions-bad", "Both bad: red.", "<i>areas where sales fell but returns increased</i>. More returns are not good, so that rise is red."), pic("v-a-summary", "What changed.", "The button at the top, or <i>what changed?</i>"), pic("v-a-tree", "A tree.", "<i>sales by area and route as a decomposition tree</i>. Click a part to open it.")) +
        h3("From when to when") + pic("v-a-gantt", "A timeline.", "<i>first and last sale date by area as a gantt</i>") +
        h3("Work with an answer") + two(pic("v-understood", "Understood as.", "Click a part to change it, for example another figure."), pic("v-explain", "Explain.", "What the number was worked out from, and its period."),
            pic("v-paging", "The next page of a list.", ""), pic("v-pinned", "Pinned.", "The question is now under the bookmark."), pic("v-not-helpful", "Thumbs down.", "One click says what was wrong. The admins see it.")) +
        h3("What it can do") + two(pic("v-a-cando", "What it can do.", "<i>what can you do?</i>")))

def messages():
    row = lambda name, title, means, do: pic(name, title, f"<br><b>Means:</b> {means}<br><b>Do:</b> {do}")
    return (p("Every message the box can show, with what it means and what to do.") + MADE +
        h3("It asks back, or can't answer") + two(
            row("v-a-askback", "It asks which data you want.", "A whole table was asked for.", "Click one, or say what goes in the table."), row("v-not-understood", "It couldn't match the question.", "No figure or list of the report was recognised.", "Name a figure and how to split it, or click one of the choices."),
            row("v-a-notfound", "The name wasn't found.", "The report has no such area, route or customer.", "Check the spelling, or ask for the whole list first."), row("v-a-target", "The report doesn't have it.", "This report holds no real targets.", "Nothing is wrong. The figure isn't in the data."),
            row("v-a-offtopic", "Not about the report.", "It answers only from the report, also when a period is named (<i>... today</i>).", "Ask something about the report: [[ask|how to ask]]."), row("v-a-private", "Personal details.", "Phone numbers, e-mails and addresses are never shown.", "Look in the system where they are kept, with your own rights.")) +
        h3("While it works") + two(
            row("v-thinking", "It is thinking.", "The AI plans the question. The time it usually takes is shown.", "Wait, or click <b>Stop</b>."), row("v-stopped", "Stopped.", "You clicked <b>Stop</b>.", "Ask again when you like."),
            row("v-busy", "Your earlier questions are still running.", "One person can have three questions running.", "Wait for one to finish."), row("v-too-long", "It took too long.", "No answer came within two minutes.", "<b>Try again</b>, or ask for a shorter period. If it happens often, the admin checks why: [[slow|Answers are slow]].")) +
        h3("Sign-in and rights") + two(
            row("v-signin-first", "Asked before signing in.", "The box doesn't know yet who you are.", "Sign in, then click <b>Try again</b>."), row("v-session-ended", "The sign-in has ended.", "12 hours without an open report or a question, 24 hours in all, the service was restarted or updated, or an admin signed people out.", "Sign in again. The question is still there: <b>Try again</b>."),
            row("v-denied", "Report access denied.", "Your account can't open this report, or may not ask questions about its data.", "Ask the report's owner for [[report-access|access and <b>Build</b> permission]].")) +
        h3("The server") + two(
            row("v-preparing", "Orange dot, no message.", "The server gets this report ready, for the first person who opens it.", "Wait a few seconds."), row("v-ai-starting", "The assistant is still starting.", "The server or the AI was just started.", "Wait a minute."),
            row("v-offline", "Can't reach the server.", "Your internet connection, or the server.", "Try again in a minute. The admin follows [[nobody|Nobody gets an answer]]."), row("v-offline-asked", "The same, after asking.", "The question didn't arrive.", "<b>Try again</b> when the dot is green.")) +
        h3("For the report's author") + two(
            row("v-link-missing", "Report link missing.", "The box doesn't know which report it is in.", "<b>Format &gt; Report link</b>: [[visual-connect/at-reportlink|paste the report's address]]."), row("v-link-invalid", "Report link invalid.", "A share link or another address was pasted.", "Open the report from its workspace and copy the address from the browser."),
            row("v-address-missing", "Server address missing.", "Only in the visual where the address is typed.", "<b>Format &gt; Connection &gt; Server address</b>."), row("v-address-invalid", "Server address invalid.", "It must start with https and have no path after the name. A port such as <code>:8443</code> is allowed.", "Type it again."),
            row("v-address-noanswer", "No server answered.", "The address is wrong, or the server is off.", "Compare it with <b>Security &gt; Web address</b> in the panel.")))

# "The Server Panel, page by page": every line of it is read from the panel's own source (ServerWindow.cs, ServerFrame.cs, ServerView.cs), 1.7.0
mk = lambda n: f'<span class="mk">{n}</span>'
pill = lambda c, t: f'<span class="pill {c}">{t}</span>'
def marked(head, *rows): return table(["No.", *head], *[[mk(n), *r] for n, r in enumerate(rows, 1)])
def panel_pages():
    G, O, R, N = (lambda t, c=c: pill(c, t) for c in "gorn")
    return (p("The panel has a bar at the top, seven areas on the left, a list beside them, and the page. What you click on the page opens on the right. This topic goes through them in that order. The numbers in a picture are the numbers in the table below it.") + MADE +
        h3("What stays on every page") + pic("p-window", "The window.", "", 860) +
        marked(["What", "What it does"],
            ["<b>The areas</b>", "Home, AI, Reports, People, Security, Updates and Activity (<b>Ctrl+1</b> to <b>Ctrl+7</b>), and <b>Guide</b> at the bottom (<b>F1</b>). The teal line marks the open one. A red number: how many problems wait on Home"],
            ["<b>The list</b>", "On Home your servers, elsewhere the parts of the area. The button at its top right hides it (<b>Ctrl+B</b>)"],
            ["<b>Add a server</b>", "The plus sign: its address, your key, its fingerprint. See [[panel-first|Connect the first admin]]"],
            ["<b>Search</b>", "Finds every page, action and server by a word (<b>Ctrl+E</b>). <b>Enter</b> opens the first one"],
            ["<b>The bell</b>", "What waits, and what was done last. The number says how many are new. [[panel-tour/p-bell|What stands in it]]"],
            ["<b>The server's name</b>", "The server you look at. With several servers, choose another one here, or in the list on Home"],
            ["<b>The state</b>", f"{G('Healthy')} no action needed. {O('Operational, with recommendations')} people get answers, but there is something to do. {R('Needs attention')} something is broken. {R('Not reachable')} the last check got no answer. {N('Not checked yet')} click <b>Refresh</b>"],
            ["<b>Manual / Live</b>", "<b>Manual</b>: the state is read only when you click <b>Refresh</b>. <b>Live</b>: every 30 seconds while the panel is in front, every 2 minutes behind other windows, never while it is minimised or busy. Beside it stands when it was last checked"],
            ["<b>Refresh</b>", "Reads the state now (<b>F5</b>). It takes a few seconds and changes nothing"],
            ["<b>More</b>", "The three dots: <b>Settings...</b> of this server, <b>Health report...</b>, <b>Technical details</b>, <b>Remove server...</b> (from this panel only: the server keeps working), and the panel's version"]) +
        p("Every edge between the parts can be pulled: drag it, or double-click it for its usual width. In a small window the list steps aside by itself. The panel remembers the widths, and which groups you closed. The line at the very bottom says what the panel did last, or why something did not work.") +
        two(pic("p-find", "The search.", "One word is enough. At the right stands the page it belongs to."), pic("p-menu-folded", "The list hidden.", "The button beside the server's name shows it again.")) +
        h3("How the panel answers you") + table(["When", "What you see"], ["You start an action", "The approval password is asked, with the action's own name on the button. <b>Back up now</b> and <b>Visual type...</b> start without it. While it runs, a line moves under the server's name, and after a moment a message at the bottom right says what is running and for how long"], ["It worked", "The message changes to what is done, for example <b>The backup is made</b>. It leaves by itself after a few seconds, or stays while the mouse is on it. <b>Server response</b> shows the server's own words. Longer work, such as an update or new report knowledge, ends with a window that you close"], ["It didn't work", "A window says what happened and what is still as before. It stays until you close it, and the bell keeps a red line about it"], ["Live finds a new problem", "A red message at the bottom right, once. <b>See it</b> opens the bell. On Home there is no message, because Home shows it"], ["You click again while something runs", "Nothing starts twice. The panel says that the last action is still running"], ["A window asks something", "The page behind it gets darker. <b>Esc</b> or <b>Cancel</b> changes nothing. Before something is removed, <b>Enter</b> keeps it"], ["A word isn't clear", "The small <b>i</b> beside it, or <b>Learn more</b> under it, explains it"]) +
        p("Movements are short, and switch off when Windows is set to show no animations. The panel follows the text size and scaling set in Windows.") +
        h3("The bell: notifications") + pic("p-bell", "Notifications, by server.", "", 860) +
        marked(["Part", "What is in it"],
            ["<b>Alerts: ...</b>", "What waits on the server you look at, worst first. The coloured words do it. A viewer sees the notice without them"],
            ["<b>This PC</b>", "What belongs to this PC and not to one server, such as a missing approval password. It is counted once, not once for each server"],
            ["<b>Other servers</b>", "Only how many things wait there, as each was last checked. A click opens that server"],
            ["<b>Recent activity: ... (this PC)</b>", "The last actions on this server, with the time and the Windows user. Red: it didn't work. <b>View activity log</b> opens the whole list"]) +
        p("The number on the bell counts what is new. The same notice is new only once: opening the bell marks it as seen. If it goes away and comes back within half an hour, it isn't counted again. If it gets worse, it is.") +
        h3("Home") + p("One question is answered here: <b>is everything working, and if not, what do I do?</b>") + pic("p-home-good", "Home when all is well.", "", 860) +
        marked(["What", "What you read there", "A click"],
            ["<b>The sentence</b>", "<b>All systems operational</b>, <b>Operational, 3 recommendations</b>, or <b>4 issues require attention</b>. Below it: the server's name, its system, and when it was checked", "<b>Try again</b> appears when the server can't be reached"],
            ["<b>Actions</b>", "<b>Prepare visual</b> (or <b>Visual address</b>), <b>Restart...</b>, <b>Address...</b>, <b>Health report</b> (the state and the last 20 actions as one web page, to send to IT), <b>Sign everyone out of the AI</b>. When a newer kit is on this PC, <b>Install update</b> stands beside it", "Starts the action. Admins only"],
            ["<b>The numbers</b>", "Questions today, active users, the median response time of the last hour (or which AI reads the questions), and how long ago the last backup was", "Opens the page behind the number"],
            ["<b>Resource usage</b>", "Memory, processor and disk of the <b>whole server</b>, each ring in two colours: <b>teal</b> is Ask My Model, <b>violet</b> is everything else on it, grey is free. The figures stand beside it. The violet part turns orange-brown, then red, when it gets full: memory from 80% and 90%, processor from 60% and 100%, disk from 85% and 95%", "Opens what it is made of: the picture with the memory, below"],
            ["<b>Components</b>", "The AI service, the cloud AI (only when one is in use), the AI engine, the web address, the reports and the server. Green works, orange works with a remark, red is where it breaks, grey is not known now", "Opens its details on the right, with the buttons for it"],
            ["<b>Services</b>", "The three programs with their versions, the model, the AI in use, today's questions, the active users, and each report's knowledge", "The arrow opens or closes the group"],
            ["<b>Address and visual</b>", "The web address, its kind, whether the visual made on this PC has the same address, the version, who you are, and your approval key", "The same"],
            ["<b>Server resources</b>", "Memory, processor and disk of the whole machine as rows with a bar", "The same. A click on a row opens the same details as its ring"],
            ["<b>Ask My Model resources</b>", "Only our part of it: the AI engine with its model, the AI service, the internet link, and on the disk the models, the program, the logs and the backups", "The same"]) +
        pic("p-details", "A click on a part opens its details.", "The same row again, <b>Esc</b> or the cross closes them.", 860) +
        pic("p-use", "A click on a ring: what uses the memory.", "", 860) +
        marked(["What", "What it says"],
            ["<b>The three rings</b>", "Click one to open it, click it again to close it. In a narrow window the names of the colours stand once below them"],
            ["<b>Ask My Model</b>", "Our part: the AI engine with its model, the AI service and the internet link together"],
            ["<b>Other</b>", "Linux or Windows itself, and every other program on the server"],
            ["<b>Available</b>", "What nobody uses now"],
            ["<b>Ask My Model breakdown</b>", "Its pieces, the largest first. Memory and processor: the AI engine, the AI service, the internet link. Disk: the AI models, the program with settings and report knowledge, the logs, the backups"]) +
        note("The processor jumps while the AI reads a question. That is normal: without a graphics card the AI uses it for 10 to 30 seconds. It is a problem only when <b>Server</b> stays <b>Low on resources</b>. A server with a kit older than 2.2.30 doesn't report our part: its rings show only used and free.") +
        pic("p-home-all", "The groups opened.", "", 860) +
        h3("Everything that can stand under the recommended actions") + p("<b>Recommended actions</b> appears on Home only when there is something. Red lines come first. This is the complete list:") +
        table(["Colour", "The line", "When", "Its button"],
            [R("Red"), "The AI service is not running / does not answer", "Nobody can ask", "<b>Restart</b>"],
            [R("Red"), "The AI engine is not running, or the AI service cannot reach it", "Only questions read by fixed rules are answered", "<b>Restart</b>"],
            [R("Red"), "The AI model is not downloaded on the server", "After a failed download", "<b>AI models...</b>"],
            [R("Red"), "The internet link is not running / No web server is running", "Power BI can't reach the AI", "<b>Restart</b> / <b>Address...</b>"],
            [R("Red"), "The server has no public address yet / The internet link's address changed", "New server, or a temporary address after a restart", "<b>Address...</b> / <b>Use the new address</b>"],
            [R("Red"), "The data disk is almost full", "95% used", "None: free space on the disk"],
            [R("Red"), "The server is low on memory", "Less than 10% free", "None: see what else runs there"],
            [R("Red"), "The server does not trust this panel's approval key", "The key was replaced", "<b>Approval key...</b>"],
            [O("Orange"), "The cloud AI is failing: the local AI answers instead", "With the reason, such as a refused key", "[[ai-settings/at-cloudai|<b>AI settings...</b>]]"],
            [O("Orange"), "No backup yet / The last backup is ... old", "From 8 days on", "<b>Back up now</b>"],
            [O("Orange"), "No visual has been prepared on this PC, or it was made for another address", "Only for the visual with the address built in", "<b>Prepare visual</b>"],
            [O("Orange"), "A report is answered without its knowledge / The AI knows only part of it", "Its model is new, or was changed", "<b>Update knowledge...</b>"],
            [O("Orange"), "The AI's embedding model is not on the server", "The search uses words only", "<b>AI models...</b>"],
            [O("Orange"), "A fixed address was saved but is not in use yet", "The last step is missing", "<b>Address...</b>"],
            [O("Orange"), "A Cloudflare tunnel set up by hand also runs on the server", "Someone installed <code>cloudflared</code> by hand. The switch to a fixed address replaces it", "<b>Address...</b>"],
            [O("Orange"), "The data disk is filling up / The processor is overloaded", "85% used / more work than processors", "None"],
            [O("Orange"), "No approval password is set up on this PC yet", "A new admin, or a new PC", "<b>Set up</b>"],
            [O("Orange"), "A newer server update is on this PC", "In the folder you last installed from", "<b>Install update</b>"],
            [O("Orange"), "This was last checked ... ago", "24 hours or more", "<b>Refresh</b>"]) +
        two(pic("p-home-notices", "Operational, with recommendations."), pic("p-home-bad", "Issues require attention.", "Start with the first red line: it is often the reason for the next ones. More than four: the first three stand there, and <b>Show ... more</b>."),
            pic("p-home-unreachable", "The server can't be reached.", "The sentence at the top says since when, and why. All lights are grey, because nobody knows now."), pic("p-home-windows", "A Windows server with a cloud AI.", "The cloud AI is one more part, and the address is the company's own.")) +
        h3("AI") + p("Three parts: <b>Overview</b> (is it working?), <b>Models and cloud</b> (which AI reads the questions) and <b>Settings</b>.") + pic("p-ai-models", "Models and cloud.", "", 860) +
        marked(["Part", "What it tells you, and what you can do"],
            ["<b>Overview</b>", "The AI service and the AI engine must both say <b>Healthy</b>. <b>Smart search</b> is the search by meaning: when it says <b>Missing</b>, the box understands fewer everyday words. Its <b>Actions</b>: <b>Restart the AI service</b> (everyone signs in again; on a Windows server with kit 2.2.67 or newer people normally stay signed in), <b>Restart the AI engine</b> (questions pause for a few seconds), <b>Upgrade AI engine</b>"],
            ["<b>AI models...</b>", "Switches to another tested model, downloads or removes one"], ["<b>Actions</b>", "<b>Local or cloud AI...</b> chooses who reads the questions"],
            ["<b>Saved cloud AIs</b>", "How many are saved. A key is never shown, only its 8-character ID"],
            ["<b>Settings</b>", "How long the AI may think, how long the model stays loaded, how many questions it reads side by side, and how many it takes at once. What to choose: [[ai-settings/at-four|The four settings]]"]) +
        two(pic("p-ai", "Overview."), pic("p-ai-settings", "Settings.")) + p("How these parts work inside: [[models|The AI models]] and [[understanding|How the AI understands a question]].") +
        h3("Reports") + p("<b>Your reports</b>: what the AI knows about each one. <b>Visual for Power BI</b>: the question box the reports use.") + pic("p-reports", "Your reports.", "", 860) +
        marked(["Part", "What it tells you, and what you can do"],
            ["<b>Update report knowledge...</b>", "After a report's model was changed and published"],
            ["<b>One line for each report</b>", f"{G('Ready')} formulas, glossary and page layout are there. {O('Partial')} one is missing, and the next line says which. {R('Field list only')} it knows only names, so it can pick a wrong figure. A report appears after someone asked in it for the first time"]) +
        p("Under a report stands one more line only when its search isn't ready: <b>Search being made</b> (about a minute for a new report), or <b>Search off (words only)</b>. More: [[indexing|How the index is made]].") + pic("p-visual", "Visual for Power BI.", "", 860) +
        marked(["Part", "What it tells you, and what you can do"],
            ["<b>Prepare visual</b>", "Makes the question box with this server's address inside. With the other visual, <b>Visual address</b> stands here"], ["<b>Actions</b>", "<b>Visual type...</b> chooses between the two visuals. <b>Visual folder</b> opens the files made on this PC"],
            ["<b>Visual</b>", "Which of [[visual-choose|the two visuals]] this server's reports use. All admins see the same"],
            ["<b>Visual on this PC</b>", f"{G('Ready for this address')} the last visual you made fits. {O('Made for an old address')} make a new one and import it into each report. {O('None yet')} nothing was made on this PC"]) +
        h3("People") + p("Two different groups: everyone who is asking questions <b>in Power BI</b> now, and the few who may use <b>this panel</b>.") + pic("p-people", "Active users.", "", 860) +
        marked(["Part", "What it tells you, and what you can do"],
            ["<b>Active users</b>", "One line for each sign-in (someone who uses two browsers has two): when they signed in, until when it lasts (24 hours at most), and today's questions: answered, not answered, failed. The questions themselves aren't kept, so nobody can read them here"],
            ["<b>Sign out selected...</b>", "Choose a line first. It ends that sign-in, for example when a PC was lost. Has the person more lines, sign out each"], ["<b>Actions</b>", "<b>Sign everyone out of the AI</b>: all have to sign in again in their report"]) +
        pic("p-access", "Admins and viewers, with one person opened.", "The list is read when you open this page. [[panel-people|Add and remove people, step by step]].", 860) +
        h3("Security") + p("Three parts: <b>Web address</b>, <b>Approval key</b> and <b>Connection</b>.") + pic("p-address", "Web address.", "", 860) +
        marked(["Part", "What it tells you, and what you can do"],
            ["<b>Change address...</b>", "The three kinds of address"], ["<b>Web address</b>", "What the question box in the reports calls. It must be the same in the visual"],
            ["<b>Kind of address</b>", f"{G('Fixed (Cloudflare)')} and {G('Your own domain')} stay. {O('Temporary (changes on restart)')} is only for trying out"],
            ["<b>Approval key</b>", f"Makes your key and its password, changes the password, or gives the key to the server. {G('Trusted by the server')} your changes are accepted. {O('Not set up on this PC')} or {O('Not registered on this server')} finish it. {R('Not trusted')} the server knows other keys, but not yours"],
            ["<b>Connection</b>", "The server's address, its kind and your access. <b>Server settings...</b> changes them, <b>Remove server...</b> is in its Actions"]) +
        two(pic("p-approval", "Approval key."), pic("p-connection", "Connection.")) +
        h3("Updates") + p("Three parts: <b>Version</b>, <b>Backups</b> and <b>All servers</b>.") + pic("p-updates", "Version.", "", 860) +
        marked(["Part", "What it tells you, and what you can do"],
            ["<b>Install update...</b>", "Sends a kit from your PC to the server you look at. The server checks its signature, makes a backup, switches, and goes back by itself when the new version doesn't answer"], ["<b>Actions</b>", "<b>Roll back</b> undoes an update; everyone signs in again"],
            ["<b>Version on the server</b>", "The kit it runs, and the day it was installed"], ["<b>Available update</b>", "A newer kit in the folder you last installed from, for this kind of server"],
            ["<b>Node.js</b>", "The program the service runs on. <b>Upgrade</b> (Linux) takes the newest one of the approved line, and goes back if the service doesn't answer on it"], ["<b>Previous version</b>", "The version you get back with <b>Roll back</b>"],
            ["<b>Backups</b>", "<b>Back up now</b> saves settings, knowledge and pinned questions. <b>Last backup</b> is orange from 8 days on. What a backup holds: [[restore|Restore a backup]]"],
            ["<b>All servers</b>", "Which server runs which version, and the update file for its kind. [[update/at-allservers|Several servers]]"]) +
        two(pic("p-backups", "Backups."), pic("p-servers", "All servers, with one opened.")) +
        h3("Activity") + p("Three parts: <b>Usage</b>, <b>Logs</b> and <b>Change history</b>.") + pic("p-users", "Usage.", "", 860) +
        marked(["Part", "What it is"],
            ["<b>Period</b>", "Today, the last 7 or 30 days, this month, last month"], ["<b>Load, Save..., Copy usage text</b>", "<b>Load</b> reads it, <b>Save...</b> makes a CSV file for Excel, <b>Copy usage text</b> copies the server's memory, processor and disk use as a text for a chat"],
            ["<b>One line for each person</b>", "Sign-ins, questions, answered, not answered (the box asked back or found nothing), failed (an error, in red), the average time and the last use. The sum stands above it. Counts are kept for 400 days"],
            ["<b>Questions per day</b>", "Dark: answered. Light: not answered"], ["<b>One line for each day</b>", "The same counts by day"]) +
        pic("p-logs", "Logs.", "Read when someone says &quot;it didn't answer&quot;.", 860) +
        marked(["Part", "What it is"],
            ["<b>Log</b>", "The AI service (questions and sign-ins), the AI engine, or the internet link"], ["<b>Show</b>", "<b>Problems only</b>, or <b>Everything</b>"], ["<b>Search</b>", "A name, a word, or a question's six-character number"],
            ["<b>One line for each event</b>", "<b>Problem</b>: an error. <b>Notice</b>: not answered, or answered another way. <b>OK</b>. The details say why, how long it took, and who read the question: <b>read by the rules</b> or <b>planned by the AI</b>. The question's text is not in the log. Double-click a line to see its raw lines"]) +
        two(pic("p-logs-all", "Everything.", "Questions read by the rules take 1 to 3 seconds, those planned by the local AI about 10 to 30."), pic("p-history", "Change history.", "Every action started from this PC, with the Windows user, the time and the result. A line changed outside the panel is noticed. The server keeps its own list of all admins' actions.")) +
        h3("Before a server is connected") + two(pic("p-home-first", "The first time.", "Click <b>Add a server</b>."), pic("p-home-notchecked", "A server that was never read.", "The panel reads nothing until you ask: click <b>Refresh</b>.")) +
        h3("What a viewer sees") + p("The same areas and the same figures. The actions that change the server are not there, and the server refuses them too. A viewer may still <b>Refresh</b>, read and save the logs of the AI service and the AI engine (not the internet link's: it could hold a secret), and prepare a visual on their own PC. A thing to do that needs an admin says <b>Contact an admin</b>.") +
        two(pic("p-viewer-home", "Home for a viewer."), pic("p-viewer-people", "Admins and viewers for a viewer.", "Their own access, and how many people the server has. The names are for admins.")))

def panel_windows():
    return (MADE + h3("Servers and people") + two(pic("p-w-add", "Add a server.", "The plus sign above the servers on Home. Three steps; each gets a tick when it is done. [[panel-first/at-addserver|Each field, with numbers]]."), pic("p-w-remove", "Remove a server from this panel.", "<b>More</b> (the three dots), <b>Remove server...</b> The server itself keeps working."), pic("p-w-addperson", "Add a person.", "<b>People &gt; Admins and viewers &gt; Add a person...</b> [[panel-people|Step by step, with numbers]]."), pic("p-w-approval", "Approval key.", "<b>Security &gt; Approval key &gt; Approval key...</b> [[panel-first/at-approval|Each button, with numbers]]."), pic("p-w-signout", "Sign everyone out of the AI.", "Asks for the approval password, like every change.")) +
        h3("The AI") + two(pic("p-w-models", "AI models.", "Only tested models can be switched on. [[ai-settings/at-localmodel|Each button, with numbers]]."), pic("p-w-aisettings", "AI settings.", "[[ai-settings/at-four|Each setting, with numbers]]."), pic("p-w-cloud", "Saved cloud AIs.", "The keys stay on the server. Only their ID is shown. [[ai-settings/at-cloudai|Each button, with numbers]]."), pic("p-w-addcloud", "Add a cloud AI.", "The key is typed by your own admin."), pic("p-w-restart", "Restart one part.", "[[nobody|Which part, with numbers]]."), pic("p-w-restart2", "The approval password.", "Asked before a change that could disturb people."), pic("p-w-engine", "Upgrade the AI engine.")) +
        h3("Reports and the visual") + two(pic("p-w-visualtype", "Which visual."), pic("p-w-visualaddress", "The address to type in the visual."), pic("p-w-prepared", "The visual is ready.", "It is kept on this PC. Import it into each report."), pic("p-w-knowledge", "Update report knowledge.", "You sign in with your own Power BI account.")) +
        h3("Address, updates and details") + two(pic("p-w-address", "Web address.", "<b>Security &gt; Web address &gt; Change address...</b> Only what belongs to the chosen kind is shown. [[address/at-setaddress|Each field, with numbers]]."), pic("p-w-web", "Settings for your IT.", "Copy the text and send it to them."), pic("p-w-rollback", "Roll back."), pic("p-w-details", "Technical details.", "For support. It holds no secret.")))
