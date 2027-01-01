// Ask My Model Server Panel - the Servers window (1.1.30, rebuilt at the owner's request of 27 Nov 2026: "a normal
// user must understand it"; replaces the text screen of 1.1.27 to 1.1.29).
//   Overview : what needs attention, the services, the server's health as bars with real units, the address and the
//              visual, and the actions in four groups
//   Logs     : the bridge's, the AI engine's and the tunnel's logs as a table in plain words (problems only, search)
//   Users    : who used the AI and how (the server's usage record from 2.2.29; on an older server, its last log lines)
//   History  : every action done from this panel (who, when, what, the result); a changed file shows
// Nothing is contacted until the owner clicks Refresh, Load or an action: the window opens on the last status kept
// on this PC, with its time. Everything goes over the encrypted SSH link (ServerLink.cs). Risky actions and updates
// ask for the approval password (ServerHistory.cs ApprovalKey). The visual is prepared and kept on THIS PC only.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    public sealed class ServersForm : Form
    {
        readonly Engine eng;
        List<ServerProfile> list = new List<ServerProfile>(); string selected = "";
        PanelState state;
        ServerLink link; bool busy;
        Snapshot snap; Health health; List<Warning> warns = new List<Warning>();
        List<LogRow> bridgeRows;   // the bridge's log as last loaded (for the report)

        // the line over the page: which server, how it is, when it was read, Live, Refresh, the rest behind the dots
        readonly Drop pick = new Drop { Nothing = "No server yet", Width = S(230) };
        readonly Pill pill = new Pill();
        readonly Label checkedAt = new Label { AutoSize = true, ForeColor = Ui.Grey, BackColor = Look.Page };
        readonly Button refresh = new Button { Text = "", Size = S(36, 34), AccessibleName = "Refresh" }, moreBtn = new Button { Text = "", Size = S(36, 34), AccessibleName = "More: settings, health report, technical details, remove server" }, listBtn = new Button { Text = "", Size = S(36, 34), AccessibleName = "Show the list" };
        // (1.4.5) Manual / Live: Live reads the server's state again by itself (LiveSchedule), quietly in the background
        readonly CheckBox live = new LiveSwitch { Text = "Live" };
        readonly System.Windows.Forms.Timer liveTimer = new System.Windows.Forms.Timer();
        readonly LiveSchedule liveSchedule = new LiveSchedule();
        bool liveInFlight;
        readonly ToolTip tips = Look.Tips();
        // (1.6.0) what runs and what is done, at the bottom right (ServerMotion.cs)
        Toasts toasts;
        // (1.4.1) one line, centred in its own height, long text ending in "..." (it was cut off at the bottom)
        readonly Label footer = new Label { Dock = DockStyle.Bottom, Height = S(30), ForeColor = Ui.Grey, Padding = P(28, 0, 12, 0), BackColor = Look.Page, Font = Look.F(8.75f), TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true };
        readonly Timer clock = new Timer { Interval = 20000 };   // only the "4 minutes ago" text: it contacts nothing
        readonly TabControl tabs = new Pages { Dock = DockStyle.Fill, Padding = new Point(16, 6) };
        // (1.7.0) the frame: the icons, the list beside them, the page, and what was clicked on the right (ServerFrame.cs)
        readonly Rail rail = new Rail(); readonly Side side = new Side(); readonly Panel sideHost = new Panel { Dock = DockStyle.Left, BackColor = Look.Side }, middle = new Panel { Dock = DockStyle.Fill, BackColor = Look.Page }, bar = new Panel { Dock = DockStyle.Top, Height = S(58), BackColor = Look.Page }, top = new Panel { Dock = DockStyle.Top, Height = S(48), BackColor = Look.Navy };
        readonly Info info = new Info { Dock = DockStyle.Right, Visible = false }; readonly Grip sideGrip = new Grip("Width of the list") { Dock = DockStyle.Left }, infoGrip = new Grip("Width of the details") { Dock = DockStyle.Right, Visible = false }; readonly Find find = new Find(); readonly Bell bell = new Bell();
        const int SideAt = 252, InfoAt = 336; int sideW = S(SideAt), infoW = S(InfoAt); bool sideOn = true, narrow; string me = "";
        readonly Place[][] places = new Place[7][]; readonly int[] at = new int[7]; readonly PageView[] views = new PageView[6];
        // Home: the answer first, what there is to do, four numbers, the parts; every other detail in groups that open
        readonly Notices notices = new Notices(); readonly Hero hero = new Hero(); readonly Numbers numbers = new Numbers(); readonly ServerUse use = new ServerUse();
        readonly DayBars dayBars = new DayBars { Dock = DockStyle.Top };
        readonly Rows partsNow = new Rows(), services = new Rows { Folded = true }, healthCard = new Rows { Folded = true }, aiCard = new Rows { Folded = true }, address = new Rows { Folded = true };
        readonly Rows aiInfo = new Rows(), reportsCard = new Rows(), peopleCard = new Rows(), addressPage = new Rows(), updatesCard = new Rows(), linkCard = new Rows();
        // what follows the situation: "Prepare visual" or "Visual address", an update waiting on this PC
        readonly Do doVisual, doVisualHome, doInstallHome; string newer; Button signOutOne;
        readonly TabControl actTabs = new Pages { Dock = DockStyle.Fill, Padding = new Point(14, 5) };
        // (1.3.1) who is signed in to the AI now (People page)
        readonly ListView signedNow = Table("Name", 130, "Account", 180, "Signed in", 108, "~Until", 108, "Questions", 78, "~Answered", 76, "~Not answered", 98, "~Failed", 56, "Last question", 112);
        readonly Label signedNowInfo = new Label { AutoSize = true, ForeColor = Ui.Grey };
        const int PageHome = 0, PageAi = 1, PageReports = 2, PagePeople = 3, PageAddress = 4, PageUpdates = 5, PageActivity = 6;
        // logs
        readonly ComboBox logSource = new Drop { DropDownStyle = ComboBoxStyle.DropDownList, Width = S(150) };
        readonly ComboBox logShow = new Drop { DropDownStyle = ComboBoxStyle.DropDownList, Width = S(140) };
        readonly TextBox logSearch = new TextBox { Width = S(200) };
        readonly Label logInfo = new Label { AutoSize = true, ForeColor = Ui.Grey, Margin = P(10, 9, 0, 0) };
        readonly ListView logList = Table("Time", 120, "Level", 75, "Event", 190, "User", 190, "Details", 470);
        List<LogRow> logRows = new List<LogRow>(); string logRowsSource = "";
        // users
        readonly ComboBox period = new Drop { DropDownStyle = ComboBoxStyle.DropDownList, Width = S(150) };
        readonly Label usersInfo = new Label { AutoSize = false, ForeColor = Ui.Grey, Dock = DockStyle.Top, Height = S(46), Padding = P(2, 4, 0, 0) };
        readonly ListView userList = Table("User", 230, "~Sign-ins", 72, "Questions", 84, "Answered", 84, "~Not answered", 100, "Failed", 64, "Average answer", 118, "Last active", 120);
        readonly ListView dayList = Table("Day", 120, "Users", 70, "Questions", 80, "Answered", 80, "Not answered", 95, "Failed", 60);
        List<UserRow> userRows = new List<UserRow>();
        // history
        readonly ComboBox histWhich = new Drop { DropDownStyle = ComboBoxStyle.DropDownList, Width = S(170) };
        readonly Label histInfo = new Label { AutoSize = true, Margin = P(10, 9, 0, 0) };
        readonly ListView histList = Table("Time", 130, "Windows user", 150, "Server", 130, "Action", 230, "Result", 360);
        List<HistoryEntry> histRows = new List<HistoryEntry>();

        public ServersForm(Engine e)
        {
            eng = e;
            Text = "Ask My Model - servers"; var room = Screen.PrimaryScreen.WorkingArea.Size; ClientSize = new Size(Math.Min(S(1180), room.Width - S(24)), Math.Min(S(800), room.Height - S(48))); MinimumSize = new Size(Math.Min(S(620), room.Width), Math.Min(S(460), room.Height)); AutoScaleMode = AutoScaleMode.None; Hands.Ready(); toasts = new Toasts(this, () => ClientSize.Height - footer.Height);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            StartPosition = FormStartPosition.CenterParent;
            Font = Look.F(9.5f); BackColor = Look.Page;

            // ---- the navy bar: the logo, the search, who you are
            var brand = Look.F(10.5f, true); var small = Look.F(9f); var face = Look.F(8.5f, true);
            top.Paint += (s, a) =>
            {
                var g = a.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic; g.DrawImage(Look.Logo, R(24, 10, 28, 28));
                if (top.Width >= S(860)) Look.Text(g, "Ask My Model", brand, new Rectangle(S(66), 0, S(140), top.Height), Color.White); if (me.Length == 0 || top.Width < S(760)) return;
                var c = new Rectangle(top.Width - S(48), S(9), S(30), S(30)); using (var b = new SolidBrush(Look.FaceBack)) g.FillEllipse(b, c); Look.Text(g, Look.Letters(me), face, c, Look.Navy, TextFormatFlags.HorizontalCenter); if (top.Width >= S(980)) Look.Text(g, me, small, new Rectangle(find.Right + S(8), 0, bell.Left - find.Right - S(18), top.Height), Look.NavyText, TextFormatFlags.Right);
            };
            top.Resize += (s, a) => { var l = top.Width >= S(860) ? S(210) : S(70); var room_ = top.Width - l - (top.Width >= S(980) ? S(250) : top.Width >= S(760) ? S(106) : S(56)); bell.Location = new Point(top.Width - (top.Width >= S(760) ? S(94) : S(46)), S(6)); var w = Math.Min(S(520), room_); find.Bounds = new Rectangle(Math.Max(l, Math.Min((top.Width - w) / 2, l + room_ - w)), S(8), w, S(32)); top.Invalidate(); };
            find.All = Everything; top.Controls.Add(find); top.Controls.Add(bell); bell.Asked = BellSays;

            // ---- the line over the page
            pick.Font = Look.F(10f, true); pick.ItemHeight = S(28); pick.AccessibleName = "Server"; tips.SetToolTip(pick, "The server you are looking at"); live.Font = Look.F(9.5f);
            var serverMenu = new ContextMenuStrip { Font = Font, ShowImageMargin = false }; Action<string, Action> item = (t, act) => serverMenu.Items.Add(t, null, (s, a) => { if (Free()) act(); });
            moreBtn.Click += (s, a) =>
            {
                serverMenu.Items.Clear(); var on = Current() != null; item("Add a server...", () => EditProfile(null)); if (on) { item("Settings...", () => EditProfile(Current())); if (!Current().IsViewer) item("Health report...", SaveReport); if (snap != null) item("Technical details", TechnicalDetails); item("Remove server...", RemoveProfile); } serverMenu.Items.Add(new ToolStripMenuItem("Panel version " + Approved.ServerPanelVersion) { Enabled = false });
                foreach (ToolStripItem i in serverMenu.Items) i.Padding = P(4, 5, 12, 5); serverMenu.Show(moreBtn, new Point(moreBtn.Width - serverMenu.GetPreferredSize(Size.Empty).Width, moreBtn.Height + S(2)));
            };
            Look.Dress(refresh, false, Ico.Refresh); Look.Dress(moreBtn, false, Ico.More); Look.Dress(listBtn, false, Ico.Panel); tips.SetToolTip(refresh, "Refresh: read the server's state now (F5)"); tips.SetToolTip(moreBtn, "More"); tips.SetToolTip(listBtn, "Show the list (Ctrl+B)");
            refresh.Click += (s, a) => RefreshStatus(); listBtn.Click += (s, a) => FoldMenu(false);
            live.CheckedChanged += (s, a) => LiveChanged();
            liveTimer.Tick += (s, a) => LiveTick();
            bar.Controls.AddRange(new Control[] { listBtn, pick, pill, checkedAt, live, refresh, moreBtn }); bar.Resize += (s, a) => PlaceBar(); bar.Paint += (s, a) =>
            {
                Look.Rule(a.Graphics, 0, bar.Height - 1, bar.Width); if (!busy) return; var part = bar.Width * 3 / 10; var x = Motion.Off ? 0 : (int)((bar.Width + part) * (runAt % 1500f / 1500f)) - part;   // (something runs: a line that moves, over the whole width where nothing may move)
                using (var b = new SolidBrush(Look.Gold)) a.Graphics.FillRectangle(b, x, bar.Height - S(3), Motion.Off ? bar.Width : part, S(3));
            };

            // ---- what there is, area by area: its places, what each shows and can do. What only an admin may do is marked so (Do.Admin)
            notices.OnDo = w => DoFix(w.Do); notices.Unfolded = ShowPage;
            notices.CanDo = w => Current() == null || !Current().IsViewer || Warning.ViewerMay(w.Do);
            doVisualHome = new Do(Ico.Chart, "Prepare visual", "The question box for Power BI", VisualMain); doVisual = new Do(Ico.Chart, "Prepare visual", "The question box for Power BI", VisualMain) { Admin = false, Main = true };
            doInstallHome = new Do(Ico.Download, "Install update...", "A newer version is available", InstallUpdate) { Main = true, Shown = () => newer != null };
            var signOutAll = new Do(Ico.Leave, "Sign everyone out of the AI", "People sign in again in their report", SignOutAll);
            places[PageHome] = new[] { new Place { Name = "Home", Icon = Ico.Home, Show = () => Current() == null || health == null ? new List<Rows>() : new List<Rows> { partsNow, services, address, healthCard, aiCard }, Acts = new[] { doInstallHome, doVisualHome, new Do(Ico.Restart, "Restart...", "The AI service, engine or link", Restart), new Do(Ico.Globe, "Address...", "Public address of the AI", AddressWindow),
                new Do(Ico.Checklist, "Health report", "The server's state as a file", SaveReport), signOutAll } } };
            // (no server yet: the first steps)
            start = new Place { Name = "Home", Acts = new[] { new Do(Ico.Add, "Add a server", "Connect to an Ask My Model server", () => EditProfile(null)) { Main = true, NoServer = true, Admin = false }, new Do(Ico.Book, "Open the guide", "First connection, step by step", OpenGuide) { NoServer = true, Admin = false }, new Do(Ico.Key, "Approval key...", "Your password for changes. Admins only", ApprovalKeyWindow) { NoServer = true } } };
            places[PageAi] = new[]
            {
                new Place { Name = "Overview", Icon = Ico.Robot, Show = () => aiInfo.Part("Status"), Acts = new[] { new Do(Ico.Restart, "Restart the AI service", "Questions pause for a moment", () => RestartPart("bridge")), new Do(Ico.Robot, "Restart the AI engine", "When the AI itself doesn't answer", () => RestartPart("ollama")), new Do(Ico.Download, "Upgrade AI engine", "The version the models were tested with", UpgradeEngine) } },
                new Place { Name = "Models and cloud", Icon = Ico.Layers, Show = () => aiInfo.Part("Active AI model"), Acts = new[] { new Do(Ico.Layers, "AI models...", "Switch, download or remove a tested model", Model) { Main = true }, new Do(Ico.Cloud, "Local or cloud AI...", "Active AI model", AiEngineWindow) } },
                new Place { Name = "Settings", Icon = Ico.Settings, Show = () => aiInfo.Part("Settings"), Acts = new[] { new Do(Ico.Settings, "AI settings...", "Response time limit, concurrency", AiSettingsWindow) { Main = true } } },
            };
            places[PageReports] = new[]
            {
                new Place { Name = "Your reports", Icon = Ico.Report, Show = () => reportsCard.Part("Your reports"), Acts = new[] { new Do(Ico.Sync, "Update report knowledge...", "After a report's model was changed", UpdateKnowledge) { Main = true } } },
                new Place { Name = "Visual for Power BI", Icon = Ico.Chart, Show = () => reportsCard.Part("Visual for Power BI"), Acts = new[] { doVisual, new Do(Ico.Swap, "Visual type...", "Address built in, or typed in the report", VisualType), new Do(Ico.Folder, "Visual folder", "The files made on this PC", () => OpenVisualFolder(null)) { Admin = false } } },
            };

            // People: who is signed in now, as a table
            var nowBox = new Panel { BackColor = Color.White };
            // (1.4.9) the note takes two lines beside the button, which covered its end before
            var nowNote = new Panel { Dock = DockStyle.Top, Height = S(44) }; signedNowInfo.AutoSize = false; signedNowInfo.Location = new Point(0, 2); nowNote.Controls.Add(signedNowInfo);
            // (1.3.1) one person signed out of the AI (admins): the button beside the note, or a right-click on their row
            signOutOne = new Button { Text = "Sign out selected...", Width = S(160), Height = S(32), Anchor = AnchorStyles.Top | AnchorStyles.Right, Enabled = false }; Look.Dress(signOutOne);
            nowNote.Controls.Add(signOutOne); nowNote.Resize += (s, a) => { signOutOne.Location = new Point(nowNote.Width - signOutOne.Width, 0); signedNowInfo.Size = new Size(Math.Max(100, nowNote.Width - signOutOne.Width - S(12)), S(40)); };
            signedNow.SelectedIndexChanged += (s, a) => { signOutOne.Enabled = signedNow.SelectedItems.Count == 1; signOutOne.Visible = signOutOne.Enabled && Current() != null && !Current().IsViewer; };
            signOutOne.Click += (s, a) => SignOutOne();
            var rowMenu = new ContextMenuStrip(); rowMenu.Items.Add("Sign this person out of the AI...", null, (s, a) => SignOutOne());
            signedNow.MouseUp += (s, a) => { if (a.Button != MouseButtons.Right || Current() == null || Current().IsViewer) return; var hit = signedNow.HitTest(a.Location); if (hit.Item == null) return; hit.Item.Selected = true; rowMenu.Show(signedNow, a.Location); };
            nowBox.Controls.Add(signedNow); nowBox.Controls.Add(nowNote);
            places[PagePeople] = new[]
            {
                new Place { Name = "Active users", Icon = Ico.Person, Below = nowBox, Acts = new[] { signOutAll } },
                new Place { Name = "Admins and viewers", Icon = Ico.People, Show = () => peopleCard.Parts(), Acts = new[] { new Do(Ico.Add, "Add a person...", "From the access request they sent you", AddPerson) { Main = true }, new Do(Ico.Copy, "Copy the server's details", "Server address and fingerprint for new users", CopyDetails) } },
            };
            places[PageAddress] = new[]
            {
                new Place { Name = "Web address", Icon = Ico.Globe, Show = () => addressPage.Part("Web address"), Acts = new[] { new Do(Ico.Globe, "Change address...", "Temporary, Cloudflare or your own domain", AddressWindow) { Main = true } } },
                // (1.2.2) the approval key is this PC's own and needs no server: a new admin sets it up BEFORE adding a server (their access
                // request carries it), and after a lost PC it is made again first
                new Place { Name = "Approval key", Icon = Ico.Key, Show = () => addressPage.Part("Approval key"), Acts = new[] { new Do(Ico.Key, "Approval key...", "Your own key and password for changes", ApprovalKeyWindow) { Main = true, NoServer = true } } },
                new Place { Name = "Connection", Icon = Ico.Server, Show = () => linkCard.Parts(), Acts = new[] { new Do(Ico.Settings, "Server settings...", "Its address and your key for it", () => EditProfile(Current())) { Main = true, Admin = false }, new Do(Ico.Close, "Remove server...", "Remove from this panel", RemoveProfile) { Admin = false } } },
            };
            places[PageUpdates] = new[]
            {
                new Place { Name = "Version", Icon = Ico.Sync, Show = () => updatesCard.Part("Version"), Acts = new[] { new Do(Ico.Download, "Install update...", "Checked and backed up before it switches", InstallUpdate) { Main = true }, new Do(Ico.Undo, "Roll back", "When a new version causes trouble", RollBack) } },
                new Place { Name = "Backups", Icon = Ico.Save, Show = () => updatesCard.Part("Backups"), Acts = new[] { new Do(Ico.Save, "Back up now", "Settings, knowledge and pinned questions", Backup) { Main = true } } },
                new Place { Name = "All servers", Icon = Ico.Server, Show = AllVersions },
            };

            // ---- Activity: logs, users, history
            logSource.Items.AddRange(new object[] { "AI service", "AI engine", "Internet link" }); logSource.SelectedIndex = 0;
            logShow.Items.AddRange(new object[] { "Problems only", "Everything" }); logShow.SelectedIndex = 0;
            var logLoad = Btn("Load", 80, LoadLogs); var logSave = Btn("Save...", 80, SaveLogs);
            logShow.SelectedIndexChanged += (s, a) => ShowLogs(); var typed = new Debounce(250, ShowLogs); logSearch.TextChanged += (s, a) => typed.Call();   // (the list follows when the typing stops, not at every letter)
            logSource.SelectedIndexChanged += (s, a) => { if (logRows.Count > 0 && logRowsSource != logSource.Text) { logRows = new List<LogRow>(); ShowLogs(); logInfo.Text = "Select Load to read the " + logSource.Text.ToLowerInvariant() + "'s log."; } };
            logList.DoubleClick += (s, a) => RawLines();
            tips.SetToolTip(logList, "Double-click a row to see its log lines.");
            var logBar = Bar(new Label { Text = "Log", AutoSize = true, Margin = P(0, 10, 6, 0) }, logSource, new Label { Text = "Show", AutoSize = true, Margin = P(14, 10, 6, 0) }, logShow,
                new Label { Text = "Search", AutoSize = true, Margin = P(14, 10, 6, 0) }, logSearch, logLoad, logSave);
            logBar.WrapContents = true; logBar.Resize += (s, a) => { var two = logBar.ClientSize.Width < S(760) ? S(92) : S(48); if (logBar.Height != two) logBar.Height = two; };
            // (1.4.8) under the bar: at its end it ran out of the window
            logInfo.AutoSize = false; logInfo.Dock = DockStyle.Top; logInfo.Height = S(26); logInfo.Margin = Padding.Empty;
            var tLogs = new TabPage("Logs") { Padding = P(0, 12, 0, 0), BackColor = Color.White }; tLogs.Controls.Add(logList); tLogs.Controls.Add(logInfo); tLogs.Controls.Add(logBar);
            logList.AccessibleName = "Log entries"; userList.AccessibleName = "Usage"; dayList.AccessibleName = "Per day"; histList.AccessibleName = "Change history"; signedNow.AccessibleName = "Active users"; logSource.AccessibleName = "Log"; logShow.AccessibleName = "Show"; logSearch.AccessibleName = "Search the log"; period.AccessibleName = "Period"; histWhich.AccessibleName = "Show";
            period.Items.AddRange(new object[] { "Today", "Last 7 days", "Last 30 days", "This month", "Last month" }); period.SelectedIndex = 2;
            var usersBar = Bar(new Label { Text = "Period", AutoSize = true, Margin = P(0, 10, 6, 0) }, period, Btn("Load", 80, LoadUsers), Btn("Save...", 80, SaveUsers), Btn("Copy usage text", 130, CopyUsage));
            var split = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Horizontal, SplitterDistance = 300 };
            split.Panel1.Controls.Add(userList);
            split.Panel2.Controls.Add(dayList); split.Panel2.Controls.Add(dayBars); split.BackColor = Color.White; split.SplitterWidth = S(14); split.Resize += (s, a) => { try { split.SplitterDistance = Math.Max(S(110), split.Height - S(134) - S(14) - Math.Min(S(170), split.Height / 3)); } catch (InvalidOperationException) { } };
            var tUsers = new TabPage("Usage") { Padding = P(0, 12, 0, 0), BackColor = Color.White }; tUsers.Controls.Add(split); tUsers.Controls.Add(usersInfo); tUsers.Controls.Add(usersBar);
            histWhich.Items.AddRange(new object[] { "This server", "All servers" }); histWhich.SelectedIndex = 0;
            histWhich.SelectedIndexChanged += (s, a) => LoadHistory();
            var histBar = Bar(new Label { Text = "Show", AutoSize = true, Margin = P(0, 10, 6, 0) }, histWhich, Btn("Save...", 80, SaveHistory), histInfo);
            var tHist = new TabPage("Change history") { Padding = P(0, 12, 0, 0), BackColor = Color.White }; tHist.Controls.Add(histList); tHist.Controls.Add(histBar);
            actTabs.TabPages.AddRange(new[] { tUsers, tLogs, tHist });
            actTabs.SelectedIndexChanged += (s, a) => { if (actTabs.SelectedTab == tHist) LoadHistory(); };
            var tAct = new TabPage("Activity") { BackColor = Look.Page, Padding = P(32, 0, 24, 12) }; tAct.Controls.Add(actTabs);
            actTabs.Appearance = TabAppearance.FlatButtons; actTabs.ItemSize = new Size(0, 1); actTabs.SizeMode = TabSizeMode.Fixed;
            var actName = new Label { Font = Look.F(16f, true), ForeColor = Ui.Ink, Dock = DockStyle.Top, Height = S(60), TextAlign = ContentAlignment.BottomLeft, Padding = P(0, 0, 0, 4), Text = "Usage" }; tAct.Controls.Add(actName);
            places[PageActivity] = new[] { new Place { Name = "Usage", Icon = Ico.People }, new Place { Name = "Logs", Icon = Ico.Library }, new Place { Name = "Change history", Icon = Ico.History } };
            actTabs.SelectedIndexChanged += (s, a) => { at[PageActivity] = actTabs.SelectedIndex; actName.Text = places[PageActivity][actTabs.SelectedIndex].Name; ShowSide(); };

            // the pages, their headers hidden: the icons choose
            tabs.Appearance = TabAppearance.FlatButtons; tabs.ItemSize = new Size(0, 1); tabs.SizeMode = TabSizeMode.Fixed;
            for (var i = 0; i < 6; i++)
            {
                var v = views[i] = i == PageHome ? new PageView(hero, notices, numbers, use) : new PageView(); v.May = May; v.Run = d => { if (Free()) d.Run(); }; v.View.Pick = Open; v.View.Closed = g => g.Folded != Flipped(g.Title); v.View.Fold = Flip;
                var t = new TabPage(Areas[i]) { BackColor = Look.Page }; t.Controls.Add(v); tabs.TabPages.Add(t);
            }
            tabs.TabPages.Add(tAct);
            tabs.SelectedIndexChanged += (s, a) => { if (tabs.SelectedIndex == PageActivity && actTabs.SelectedTab == tHist) LoadHistory(); rail.Open = tabs.SelectedIndex; Shut(); ShowPage(); ShowSide(); PageIn(); };
            var icons = new[] { Ico.Home, Ico.Robot, Ico.Report, Ico.People, Ico.Shield, Ico.Sync, Ico.Pulse }; rail.Set(Areas.Select((n, i) => new Rail.One { Name = n, Icon = icons[i], Tip = "Ctrl+" + (i + 1), Act = () => GoPage(i) }), new Rail.One { Name = "Guide", Icon = Ico.Help, Tip = "How to use this panel (F1)", Act = OpenGuide }); rail.Open = 0;
            sideHost.Controls.Add(side); sideHost.Resize += (s, a) => PlaceSide();
            sideGrip.Move_ = d => { sideW += d; Adapt(); }; infoGrip.Move_ = d => { infoW -= d; Adapt(); }; sideGrip.Done = infoGrip.Done = KeepLook; sideGrip.Reset = () => { sideW = S(SideAt); Adapt(); KeepLook(); }; infoGrip.Reset = () => { infoW = S(InfoAt); Adapt(); KeepLook(); }; info.Close = Shut;
            footer.Paint += (s, a) => Look.Rule(a.Graphics, 0, 0, footer.Width);
            middle.Controls.Add(tabs); middle.Controls.Add(footer); middle.Controls.Add(bar);
            Controls.Add(middle); Controls.Add(infoGrip); Controls.Add(info); Controls.Add(sideGrip); Controls.Add(sideHost); Controls.Add(rail); Controls.Add(top); Resize += (s, a) => Adapt(); var order = new Control[] { top, rail, sideHost, sideGrip, middle, infoGrip, info }; for (var i = 0; i < order.Length; i++) order[i].TabIndex = i; bar.TabIndex = 0; tabs.TabIndex = 1;

            pick.SelectedIndexChanged += (s, a) => { if (pick.SelectedItem != null && pick.SelectedItem.ToString() != selected) { selected = pick.SelectedItem.ToString(); SaveProfiles(); SwitchServer(); } };
            clock.Tick += (s, a) => ShowChecked();
            Shown += (s, a) => { ServerLink.WipeStaleTemp(); Reload(); clock.Start(); views[PageHome].View.Select(); };
            // (security review: closing in the middle of an action left its key file or port forward behind)
            FormClosing += (s, a) => { if (busy) { a.Cancel = true; Msg.Info(this, "Ask My Model", "Wait until the panel finishes the current action, then close."); } };
            FormClosed += (s, a) => { clock.Stop(); liveTimer.Stop(); if (link != null) link.Dispose(); };
            // (Live: coming back to the window or out of the taskbar plans the next check from now)
            Activated += (s, a) => LivePlan(); Resize += (s, a) => { if (WindowState != FormWindowState.Minimized) LivePlan(); };
        }

        // ------------------------------------------------------------------------------------------------ layout
        // (1.3.1) who is signed in now and what they did today (counts and times only: questions are never kept)
        void FillSignedNow(Health h)
        {
            // (1.4.8) Live reads this again every 30 seconds: the person chosen and the place in the list stay
            var chosen = signedNow.SelectedItems.Count == 1 ? ((Health.SignedInPerson)signedNow.SelectedItems[0].Tag).Ref : null;
            var topRef = signedNow.TopItem == null ? null : ((Health.SignedInPerson)signedNow.TopItem.Tag).Ref;
            signedNow.BeginUpdate(); signedNow.Items.Clear();
            Func<DateTime?, string> at = d => d == null ? "-" : Words.Stamp(d.Value, TimeZoneInfo.Local, DateTime.UtcNow);
            foreach (var p in h.SignedInPeople.OrderByDescending(x => x.Last ?? x.Since ?? DateTime.MinValue))
                signedNow.Items.Add(new ListViewItem(new[] { p.Name, p.Account, at(p.Since), at(p.Until), p.Questions.ToString(CultureInfo.InvariantCulture), p.Answered.ToString(CultureInfo.InvariantCulture),
                    p.NotAnswered.ToString(CultureInfo.InvariantCulture), p.Failed.ToString(CultureInfo.InvariantCulture), at(p.Last) }) { Tag = p });
            signedNow.EndUpdate();
            foreach (ListViewItem it in signedNow.Items)
            {
                var r = ((Health.SignedInPerson)it.Tag).Ref; if (r.Length == 0) continue;
                if (r == chosen) it.Selected = true;
                if (r == topRef) { try { signedNow.TopItem = it; } catch (InvalidOperationException) { } }
            }
            signedNowInfo.Text = !h.HasSignedInPeople ? (h.SignedIn >= 0 ? h.SignedIn + " signed in now. Install update 2.2.41 to see who." : "Install update 2.2.41 to see who is signed in.")
                : h.SignedInPeople.Count == 0 ? "No active users."
                : h.SignedInPeople.Count + (h.SignedInPeople.Count == 1 ? " active user" : " active users") + ". Question counts are for today. Question text is not stored. For earlier days, see Activity > Usage.";
        }
        static readonly string[] Areas = { "Home", "AI", "Reports", "People", "Security", "Updates", "Activity" }; Place start;
        // may this person do it here and now? (the server refuses it anyway)
        bool May(Do d) { var p = Current(); return (p != null || d.NoServer) && (!d.Admin || p == null || !p.IsViewer) && (d.Shown == null || d.Shown()); }
        void ShowPage()
        {
            var i = tabs.SelectedIndex; if (i < 0 || i >= views.Length || state == null) return; var none = Current() == null; hero.Visible = true; notices.Visible = notices.Lines > 0; numbers.Visible = !none && health != null; use.Visible = numbers.Visible && use.Has;
            views[i].Show(i == PageHome && none ? start : places[i][at[i]], i != PageHome);
            // (what is open on the right is said anew with every answer of the server; gone when its row is gone)
            if (info.Visible) { var v = views[i].View; var row = v.Find(info.Key); var note = v.NoteOf(info.Key); if (row != null) info.Set(info.Key, row, ""); else if (note == null) Shut(); }
            ReadAccess();
        }
        void ShowSide()
        {
            if (state == null) return; var i = tabs.SelectedIndex; var away = new RowLink { Text = "Hide the list", Tip = "Ctrl+B", Act = () => FoldMenu(true) };
            if (i == PageHome) side.Set("Servers", list.Select(p => { var now = p.Name == selected; var s = now ? snap : ServerLink.LoadSnapshot(eng.P, p.Name); var on = p; return new Side.One { Name = p.Name, On = now, Light = !now || snap == null ? (Color?)null : notReached != null ? Ui.Red : Ui.Of(pill.Is), Sub = now ? pill.Text : s == null ? "Not checked yet" : "Checked " + Words.Ago(s.CheckedUtc, DateTime.UtcNow), Act = () => { if (!busy) pick.SelectedItem = on.Name; } }; }), new RowLink { Text = "Add a server", Act = () => { if (Free()) EditProfile(null); } }, away);
            else side.Set(Areas[i], places[i].Select((p, k) => new Side.One { Name = p.Name, Icon = p.Icon, On = k == at[i], Act = () => GoPlace(i, k) }), null, away);
            PlaceSide();
        }
        void PlaceSide() { var more = side.Need > sideHost.Height; sideHost.HorizontalScroll.Maximum = 0; sideHost.HorizontalScroll.Visible = false; side.Bounds = new Rectangle(0, more ? sideHost.AutoScrollPosition.Y : 0, sideHost.Width - (more ? SystemInformation.VerticalScrollBarWidth : 0), more ? side.Need : sideHost.Height); if (sideHost.AutoScroll != more) sideHost.AutoScroll = more; }
        void GoPlace(int page, int place)
        {
            if (page == PageActivity) { GoPage(page); actTabs.SelectedIndex = place; return; } var other = at[page] != place; at[page] = place; if (tabs.SelectedIndex != page) { GoPage(page); return; } if (other) Shut(); ShowPage(); ShowSide(); if (other) PageIn();
        }
        // a row was clicked: its details on the right; the same row again closes them
        void Open(string key, string note, CardRow row)
        {
            if (info.Visible && info.Key == key) { Shut(); return; } if (note.Length == 0 && views[Math.Min(tabs.SelectedIndex, 5)].View.Find(key) == null) return;   // (its row went with an answer that came at this very moment)
            info.Set(key, row, note); foreach (var v in views) v.View.Open = key; info.Visible = true; Adapt(); views[Math.Min(tabs.SelectedIndex, 5)].View.Invalidate(); if (Hands.Keyboard) info.SelectNextControl(info, true, true, true, false);
        }
        void Shut()
        {
            if (!info.Visible) return; var had = info.ContainsFocus; info.Visible = false; foreach (var v in views) { v.View.Open = ""; v.View.Invalidate(); } Adapt(); if (had && tabs.SelectedIndex < views.Length) views[tabs.SelectedIndex].View.Focus();
        }
        // the edges: as wide as this person made them, as far as the window has room. A small window folds the list away by itself; beside the
        // details it steps aside when the page would get too narrow; with still less room the details take the page's place
        void Adapt()
        {
            if (WindowState == FormWindowState.Minimized || ClientSize.Width == 0) return; var w = ClientSize.Width - rail.Width; var small = ClientSize.Width < S(900); if (small != narrow) { narrow = small; sideOn = !small && (state == null || !state.MenuSmall); }
            SuspendLayout(); sideW = Math.Max(S(190), Math.Min(sideW, S(420))); infoW = Math.Max(S(260), Math.Min(infoW, S(640))); int page = S(440); var sw = Math.Min(sideW, Math.Max(S(190), w - page - sideGrip.Width)); int least = S(260) + infoGrip.Width; var list_ = sideOn && !(info.Visible && w - sw - sideGrip.Width - least < page); if (list_) sideHost.Width = sw; sideHost.Visible = sideGrip.Visible = list_; listBtn.Visible = !list_;
            var room = w - (list_ ? sw + sideGrip.Width : 0); var over = info.Visible && room - least < page; middle.Visible = !over; infoGrip.Visible = info.Visible && !over; if (over) info.Dock = DockStyle.Fill; else { info.Dock = DockStyle.Right; info.Width = Math.Max(S(260), Math.Min(infoW, room - page - infoGrip.Width)); } ResumeLayout(); PlaceBar();
        }
        void FoldMenu(bool away) { sideOn = !away; if (!away && !sideHost.Visible) Shut(); if (!narrow && state != null && state.MenuSmall != away) { state.MenuSmall = away; KeepLook(); } Adapt(); ShowSide(); (away ? (Control)listBtn : side).Focus(); }
        bool Flipped(string group) { return state != null && ("|" + state.Groups + "|").Contains("|" + group + "|"); }
        void Flip(string group) { if (state == null) return; var l = state.Groups.Split(new[] { '|' }, StringSplitOptions.RemoveEmptyEntries).ToList(); if (!l.Remove(group)) l.Add(group); state.Groups = string.Join("|", l); KeepLook(); ShowPage(); }
        // this window's own look, kept on this PC (in 100% points: the same on a screen with another scaling)
        void KeepLook() { if (state == null || state.Unreadable) return; state.SideWidth = (int)Math.Round(sideW / K); state.InfoWidth = (int)Math.Round(infoW / K); try { ServerLink.SaveState(eng.P, state); } catch (Exception e) { Log.Write("the window's look was not kept: " + e.Message); } }
        // everything the search can find: the places, what can be done there, what the rows offer, the servers
        IEnumerable<Find.One> Everything()
        {
            if (Current() == null) { foreach (var d in start.Acts) { var o = d; yield return new Find.One { Name = o.Text, Where = "Home", Go = () => { if (Free()) o.Run(); } }; } yield break; }
            for (var i = 0; i < places.Length; i++) for (var k = 0; k < places[i].Length; k++)
            {
                int a = i, b = k; var p = places[i][k]; var where = i == PageHome ? "Home" : Areas[i] + " > " + p.Name; yield return new Find.One { Name = p.Name, Where = Areas[i], Go = () => GoPlace(a, b) };
                foreach (var d in p.Acts.Where(May)) { var o = d; yield return new Find.One { Name = o.Text, Where = where, Go = () => { GoPlace(a, b); if (Free()) o.Run(); } }; }
                if (p.Show != null) foreach (var g in p.Show().SelectMany(x => x.Parts())) foreach (var row in g.rows) foreach (var l in row.Links) { var key = RowsView.Key(g, row); var r = row; yield return new Find.One { Name = row.Left.Trim() + ": " + l.Text, Where = where, Go = () => { GoPlace(a, b); if (!info.Visible || info.Key != key) Open(key, "", r); } }; }
            }
            foreach (var p in list) { var o = p; yield return new Find.One { Name = o.Name, Where = "Servers", Go = () => { GoPage(PageHome); if (!busy) pick.SelectedItem = o.Name; } }; }
        }
        // (1.6.0) a page that opens comes up a short way: a picture of it moves, so nothing has to be laid out again on the way
        void PageIn()
        {
            if (Motion.Off || !Visible || Opacity < 1 || tabs.SelectedTab == null) return; var w = System.Diagnostics.Stopwatch.StartNew(); tabs.Update(); var b = Shade.Take(tabs); if (b == null) return; if (w.ElapsedMilliseconds > 90) { b.Dispose(); return; }   // (a slow PC: the page is simply there)
            var c = new Entering(b) { Bounds = tabs.Bounds }; middle.Controls.Add(c); c.BringToFront(); Motion.Go(c, "in", Motion.Normal, t => { c.At = t; c.Invalidate(); }, () => { middle.Controls.Remove(c); c.Dispose(); });
        }
        sealed class Entering : Control
        {
            readonly Bitmap b; public float At; public Entering(Bitmap x) { b = x; SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.Opaque, true); SetStyle(ControlStyles.Selectable, false); }
            protected override void OnPaint(PaintEventArgs e) { e.Graphics.Clear(Look.Page); e.Graphics.DrawImageUnscaled(b, 0, (int)Math.Round(S(12) * (1 - At))); if (At < 1) using (var v = new SolidBrush(Color.FromArgb((int)(235 * (1 - At)), Look.Page))) e.Graphics.FillRectangle(v, ClientRectangle); }
            protected override void Dispose(bool d) { if (d) b.Dispose(); base.Dispose(d); }
        }
        // (1.5.0) the panel's own guide (docs\Server-Panel-Guide.html, installed with the panel), in the person's browser
        void OpenGuide()
        {
            var file = Path.Combine(eng.P.Root, "docs", "Server-Panel-Guide.html");
            if (!File.Exists(file)) { Msg.Info(this, "The guide is not on this PC", "Install the Server Panel again: its setup brings the guide."); return; }
            try { Process.Start(new ProcessStartInfo(file) { UseShellExecute = true }); Say("The guide opens in your browser.", Level.Ok); }
            catch (Exception e) { Msg.Info(this, "The guide could not be opened", e.Message + Environment.NewLine + Environment.NewLine + "Open it yourself: " + file); }
        }
        // (1.3.0) one part restarted from its own page (the same approval and action as Restart...)
        void RestartPart(string arg)
        {
            if (!Free()) return;
            var what = arg == "bridge" ? "the AI service" : arg == "ollama" ? "the AI engine" : "the internet link";
            var effect = arg == "bridge" ? Again() : arg == "ollama" ? "Questions pause for a few seconds."
                : health != null && health.IsFixed ? "The fixed address stays the same: questions pause for a few seconds."
                : "The temporary address changes: after it, Address... > Temporary > Use it, then " + ServerPlatform.VisualStep(health) + ".";
            if (!Approve("Restart " + what + " on " + Current().Name + "? " + effect, "restart", arg)) return;
            Run(History.ActionName("restart", arg), "restart", new[] { arg }, arg);
        }
        // (1.4.8) what restarting the AI service means for the people signed in: a server that keeps the sign-ins (on Windows, where they
        // are kept encrypted) doesn't ask them again. (1.6.3: from release 2.2.67; the ones before could not write them on an installed
        // server, so the panel promised too much). An update, going back and a new address still ask everyone again.
        string Again()
        {
            Version v; var keeps = health != null && health.IsWindows && Version.TryParse(Words.ReleaseVersion(health.Release) ?? "", out v) && v >= new Version(2, 2, 67);
            return keeps ? "Questions pause for a few seconds; people normally stay signed in." : "Everyone signed in must sign in again.";
        }
        protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
        {
            if (keyData == Keys.F5 && refresh.Enabled) { RefreshStatus(); return true; }
            if (keyData == Keys.F1) { OpenGuide(); return true; }
            if (keyData == (Keys.Control | Keys.B)) { FoldMenu(sideHost.Visible); return true; }
            if (keyData == (Keys.Control | Keys.E)) { find.Start(); return true; }
            if (keyData >= (Keys.Control | Keys.D1) && keyData <= (Keys.Control | Keys.D7)) { GoPage((int)(keyData - (Keys.Control | Keys.D1))); return true; }
            if (keyData == Keys.Escape && find.Open) { find.Away(); return true; }
            if (keyData == Keys.Escape && bell.Open) { bell.Shut(); return true; }
            if (keyData == Keys.Escape && info.Visible) { Shut(); return true; }
            return base.ProcessCmdKey(ref msg, keyData);
        }
        static ListView Table(params object[] cols)
        {
            var lv = new ListView { Dock = DockStyle.Fill, View = View.Details, FullRowSelect = true, GridLines = false, HideSelection = false, BorderStyle = BorderStyle.FixedSingle, HeaderStyle = ColumnHeaderStyle.Nonclickable };
            for (var i = 0; i < cols.Length; i += 2) { var c = (string)cols[i]; lv.Columns.Add(c.TrimStart('~'), (int)cols[i + 1]).Tag = c[0] == '~' ? "less" : null; }   // (~: steps aside first when there is little room)
            Look.Table(lv); return lv;
        }
        static ListView Rich(string[] cols, Func<ListViewItem, Look.Entry> look) { var lv = new ListView { View = View.Details, FullRowSelect = true, HideSelection = false, MultiSelect = false }; foreach (var c in cols) lv.Columns.Add(c); Look.Rich(lv, look); return lv; }
        static FlowLayoutPanel Bar(params Control[] items)
        {
            var b = new FlowLayoutPanel { Dock = DockStyle.Top, Height = S(48), WrapContents = false, Padding = P(0, 2, 0, 8) };
            foreach (var c in items) { if (c.Margin == new Padding(3)) c.Margin = P(0, 3, 8, 0); b.Controls.Add(c is TextBox ? new SearchBox((TextBox)c, S(220)) : c); }
            return b;
        }
        Button Btn(string text, int w, Action click, string icon = null, bool main = false, bool dark = false)
        {
            var b = new Button { Text = text, Width = S(w), Height = S(32), Margin = P(0, 2, 8, 8) };
            b.Click += (s, a) => { if (Free()) click(); };
            b.Width = Math.Max(S(w), TextRenderer.MeasureText(text, Font).Width + S(24) + (icon == null || text.Length == 0 ? 0 : S(22))); return Look.Dress(b, main, icon, false, dark);
        }
        // (1.4.7) one action at a time, however it was started (a button, a card's link, a notice, a tab): the end of the first
        // took the second one's "busy" away, so the window could be closed or another server chosen while it still ran
        bool Free()
        {
            if (busy) { Say("Another action is still running. Try again when it finishes.", Level.Notice); toasts.Note("Another action is still running."); }
            return !busy;
        }
        // (1.4.7) a short call to the server while a small window says so: this window keeps answering Windows (it showed "Not
        // responding" for up to a minute when the server was slow), and nothing else can be clicked meanwhile
        sealed class Spin : Control { public float Ms; public Action Turn; protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); Motion.Loop(this, "turn", t => { Ms = t; if (Turn != null) Turn(); }); } }
        static T Wait<T>(IWin32Window owner, string words, Func<T> job)
        {
            var t = Task.Run(job);
            try { if (t.Wait(150)) return t.Result; } catch (AggregateException) { }
            if (!t.IsCompleted)
                using (var f = new Form { Text = "Ask My Model", ClientSize = new Size(420, 76), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, ControlBox = false, ShowInTaskbar = false, BackColor = Color.White })
                {
                    f.Controls.Add(new Label { Text = words, UseMnemonic = false, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft, Padding = P(60, 0, 16, 0), Font = Look.F(9.75f) });
                    var ring = new Spin { Dock = DockStyle.Left, Width = S(1) }; f.Controls[0].Paint += (s, a) => Motion.Ring(a.Graphics, new Rectangle(S(22), (((Control)s).Height - S(24)) / 2, S(24), S(24)), ring.Ms, Ui.Blue, Ui.Track); ring.Turn = () => { if (f.Controls.Count > 0) f.Controls[0].Invalidate(R(16, 0, 40, 200)); }; f.Controls.Add(ring);
                    f.FormClosing += (s, a) => { if (!t.IsCompleted) a.Cancel = true; };
                    f.Shown += (s, a) => t.ContinueWith(x => f.BeginInvoke((Action)f.Close));
                    Ui.Fit(f).ShowDialog(owner);
                }
            return t.GetAwaiter().GetResult();
        }
        void PlaceBar()
        {
            // (1.4.8) a narrow window: words give way first, never the state
            var y = S(12); var gap = S(6); var right = bar.Width - S(16); if (bar.Width < S(60)) return; moreBtn.Location = new Point(right -= moreBtn.Width, y); refresh.Location = new Point(right -= refresh.Width + gap, y); live.Location = new Point(right -= live.Width + gap, y);
            var x = S(20); if (listBtn.Visible) { listBtn.Location = new Point(S(12), y); x = listBtn.Right + S(8); } var want = TextRenderer.MeasureText(pick.SelectedItem == null ? pick.Nothing : pick.SelectedItem.ToString(), pick.Font).Width + S(52); pick.Width = Math.Max(S(110), Math.Min(want, right - x - gap)); pick.Location = new Point(x, y + (S(34) - pick.Height) / 2);
            pill.Location = new Point(pick.Right + S(8), S(16)); pill.Visible = pill.Right < right - gap;
            // (not enough room: the short form, the time only; it never runs under Refresh or Live)
            if (snap != null && pill.Right + S(12) + checkedAt.PreferredWidth > right - S(12))
            {
                // (1.4.8) the time alone only for a check of today: "16:20" of three days ago read as today's
                var when = Words.Stamp(snap.CheckedUtc, TimeZoneInfo.Local, DateTime.UtcNow);
                checkedAt.Text = snap.CheckedUtc.ToLocalTime().Date == DateTime.Now.Date ? "Checked " + when.Split(' ').Last() : when;
            }
            checkedAt.Visible = pill.Visible && pill.Right + S(12) + checkedAt.PreferredWidth <= right - gap;   // (its full words are in the footer)
            checkedAt.Location = new Point(right - checkedAt.PreferredWidth - S(8), y + (S(34) - checkedAt.PreferredHeight) / 2);
        }

        // ------------------------------------------------------------------------------------------------ servers
        ServerProfile Current() { return list.FirstOrDefault(p => p.Name == selected); }
        void SaveProfiles()
        {
            var shown = Current();
            try { ServerLink.Save(eng.P, list, selected); } catch (Exception e) { Say("The servers could not be saved: " + e.Message, Level.Problem); }
            // (1.6.5) a second panel of this account added, changed or removed servers
            if (!ReferenceEquals(shown, Current())) { BeginInvoke((Action)Reload); return; }
            if (pick.Items.Cast<object>().Select(x => x.ToString()).SequenceEqual(list.Select(x => x.Name))) return;
            pick.Items.Clear(); foreach (var p in list) pick.Items.Add(p.Name); pick.SelectedItem = selected;
        }
        void Reload()
        {
            state = ServerLink.LoadState(eng.P);
            live.Checked = state.LiveRefresh; LiveLook(); if (state.SideWidth > 0) sideW = S(state.SideWidth); if (state.InfoWidth > 0) infoW = S(state.InfoWidth); sideOn = !narrow && !state.MenuSmall; Adapt();
            list = ServerLink.Load(eng.P, out selected);
            pick.Items.Clear(); foreach (var p in list) pick.Items.Add(p.Name);
            if (Current() == null && list.Count > 0) selected = list[0].Name;
            if (Current() != null) pick.SelectedItem = selected;
            SwitchServer();
            var miss = ServerLink.MissingSsh(); if (miss != null) Say(miss, Level.Problem);
            if (ServerLink.StoreDamaged != null) Say("The list of servers was damaged (a power cut can do that) and was put aside as " + ServerLink.StoreDamaged + ". Please add your servers again: an admin has to allow the new keys.", Level.Problem);
            if (ServerLink.StoreUnread != null) Say("The saved servers could not be read (" + ServerLink.StoreUnread + "). Nothing is changed or lost: close the panel, then open it again.", Level.Problem);
        }
        void SwitchServer()
        {
            if (link != null) { link.Dispose(); link = null; }
            notReached = null;
            logRows = new List<LogRow>(); ShowLogs(); userRows.Clear(); ShowUsers(new List<UsageDay>()); bridgeRows = null;
            logInfo.Text = "Select Load to read the log."; usersInfo.Text = "Select Load to see who used the AI in that period.";
            var p = Current();
            accessOf = null; people = null; accessSays = ""; saidOff = false; toasts.Clear(); signedNow.Items.Clear(); signedNowInfo.Text = "Select Refresh to see who is signed in."; foreach (var v in views) v.View.Set(new List<Rows>(), ""); bell.Shut(); Shut(); info.Set("", new CardRow(), "");   // (nothing of the last server stays, not even where it can't be seen)
            refresh.Enabled = p != null; signOutOne.Visible = false;   // (a viewer sees every page; what changes something isn't offered: May)
            snap = p == null ? null : ServerLink.LoadSnapshot(eng.P, p.Name);
            liveSchedule.Done(true, snap == null ? DateTime.MinValue : snap.CheckedUtc); LivePlan();   // (Live: another server starts its own count)
            Render();
            if (p == null) Say("No servers. Select Add a server to get started.", Level.Notice);
            else if (live.Checked) Say("Live: " + p.Name + "'s state is read again by itself.", Level.Ok);
            else if (snap == null) Say("Not checked yet: select Refresh to read " + p.Name + "'s state.", Level.Notice);
            else Say(p.Name + ": last known status. Select Refresh to update.", Level.Ok);
            LoadHistory();
        }
        ServerLink Link()
        {
            if (link != null) return link;
            var p = Current(); if (p == null) return null;
            try { link = new ServerLink(eng.P, p); return link; }
            catch (Exception e) { Say(e.Message + " Open Settings... to finish setting this server up.", Level.Problem); return null; }
        }

        // ------------------------------------------------------------------------------------------------ status
        // (1.6.4) every read has a number: an answer that comes after a newer one is dropped
        int reads, newest;
        static Snapshot ReadState(ServerLink l)
        {
            var s = new Snapshot { CheckedUtc = DateTime.UtcNow };
            var r = l.Act("status", null, null, 30000);
            if (r.Item1 != 0) { s.Reached = false; s.Problem = ServerRules.SshProblem(r.Item2) ?? ("the connection ended with " + r.Item1); return s; }
            s.Reached = true; s.StatusText = r.Item2;
            try { s.Api = l.AdminRequest("GET", "/api/admin/status"); }
            catch (Exception e) { s.Api = "{\"error\":" + Quote(e.Message) + "}"; }
            return s;
        }
        void RefreshStatus() { accessOf = null; RefreshStatus(null); }
        void RefreshStatus(Action after)
        {
            if (!Free()) return;
            var l = Link(); if (l == null) return;
            var p = Current(); var n = ++reads;
            Busy(true, "Reading " + p.Name + "'s state over the secure connection...", true);
            Task.Run(() => ReadState(l)).ContinueWith(t => UI(() =>
            {
                Busy(false, null); newest = n;
                liveSchedule.Done(!t.IsFaulted && t.Result.Reached, DateTime.UtcNow); LivePlan();   // (Live: the next check counts from this one)
                if (t.IsFaulted) { Say("Could not reach " + p.Name + ": " + t.Exception.GetBaseException().Message, Level.Problem); NotReached(t.Exception.GetBaseException().Message); if (after != null) after(); return; }   // (after: the offer that belongs to a change that worked)
                var s = t.Result;
                if (!s.Reached)
                {
                    Say("Could not reach " + p.Name + ": " + s.Problem + ". The last saved state is still shown.", Level.Problem);
                    NotReached(s.Problem); if (after != null) after(); return;
                }
                notReached = null; snap = s; SaveProfiles(); ServerLink.SaveSnapshot(eng.P, p.Name, s);
                Render();
                Say(p.Name + " checked.", Level.Ok);
                if (after != null) after();
            }));
        }
        // ------------------------------------------------------------------------------------------------ live refresh (1.4.5)
        void LiveLook()
        {
            live.Text = live.Checked ? "Live" : "Manual"; live.Invalidate();
            tips.SetToolTip(live, live.Checked ? "Live: the state is read again by itself, every 30 seconds while this window is in front (2 minutes behind other windows; slower if the server doesn't answer). Select for Manual."
                : "Manual: the state is read only when you select Refresh. Select for Live (every 30 seconds while this window is in front).");
        }
        void LiveChanged()
        {
            LiveLook();
            if (state != null && state.LiveRefresh != live.Checked && !state.Unreadable) { state.LiveRefresh = live.Checked; try { ServerLink.SaveState(eng.P, state); } catch { } }
            liveSchedule.Failures = 0;
            if (live.Checked) { Say("Live: " + (Current() == null ? "" : Current().Name + "'s ") + "state is read again every 30 seconds while this window is in front.", Level.Ok); LivePlan(); }
            else { liveTimer.Stop(); Say("Manual: the state is read when you select Refresh.", Level.Ok); }
        }
        // the next check, planned from now (only one is ever planned; none while Manual)
        void LivePlan(int atLeastMs = 1000)
        {
            liveTimer.Stop();
            if (!live.Checked || IsDisposed) return;
            liveTimer.Interval = Math.Max(atLeastMs, liveSchedule.NextMs(Form.ActiveForm == this, DateTime.UtcNow));
            liveTimer.Start();
        }
        void LiveTick()
        {
            liveTimer.Stop();
            var dialog = OwnedForms.Any(f => f.Visible) || (Form.ActiveForm != null && Form.ActiveForm != this && Form.ActiveForm.Modal);
            if (!LiveSchedule.MayRun(live.Checked, WindowState == FormWindowState.Minimized, busy, liveInFlight, dialog, Current() != null)) { LivePlan(5000); return; }
            var l = Link(); if (l == null) { LivePlan(LiveSchedule.FrontS * 1000); return; }
            var p = Current(); var n = ++reads;
            liveInFlight = true;
            // (quietly: the window is not blocked, the buttons stay as they are; one check at a time)
            Task.Run(() => ReadState(l)).ContinueWith(t => UI(() =>
            {
                liveInFlight = false;
                // (another server was shown meanwhile, the panel went Manual, or a newer answer is there: this result is not used)
                if (link != l || !live.Checked || n < newest) { LivePlan(); return; }
                var ok = !t.IsFaulted && t.Result.Reached;
                if (busy) { liveTimer.Stop(); liveTimer.Interval = 5000; liveTimer.Start(); return; }   // (what runs has the word: this answer is not used and doesn't count, Live looks again right after)
                liveSchedule.Done(ok, DateTime.UtcNow); LivePlan();
                if (ok)
                {
                    newest = n; var back = notReached != null; notReached = null;
                    snap = t.Result; ServerLink.SaveSnapshot(eng.P, p.Name, snap); Render(); TellNews();
                    if (back) Say("Live: " + p.Name + " answers again.", Level.Ok); if (back && saidOff) { saidOff = false; toasts.Done(p.Name + " answers again"); }   // (the message that it didn't is over)
                }
                else
                {
                    var why = t.IsFaulted ? t.Exception.GetBaseException().Message : t.Result.Problem; var wait = liveSchedule.BaseSeconds(Form.ActiveForm == this);
                    NotReached(why); TellNews(); Say("Live: " + p.Name + " did not answer (" + why + "); trying again in " + (wait / 60) + " min. The last state is still shown.", Level.Notice);
                }
            }));
        }
        // (1.4.8) the last check didn't reach the server: said on the page until one does (the green dots of the last state read as
        // "working" while the server was off)
        string notReached;
        void NotReached(string why) { notReached = string.IsNullOrEmpty(why) ? "no answer" : why; Render(); }
        static string Quote(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "'").Replace("\r", " ").Replace("\n", " ") + "\""; }

        void ShowChecked()
        {
            if (snap == null) { checkedAt.Text = Current() == null ? "" : "Not checked yet"; }
            HeroNow();
            if (snap != null) checkedAt.Text = "Checked " + Words.Stamp(snap.CheckedUtc, TimeZoneInfo.Local, DateTime.UtcNow) + "  (" + Words.Ago(snap.CheckedUtc, DateTime.UtcNow) + ")";
            PlaceBar();
        }
        // (1.4.7) the updates in the folder last chosen, both kinds of server (its Linux and Windows folders too), read in the
        // background: a network folder that doesn't answer held the window for half a minute at every refresh
        string kitsOf; string[] kits = new string[0]; bool kitsReading; DateTime kitsAt;
        IEnumerable<string> KitFiles(string folder)
        {
            if (kitsOf != folder) { kitsOf = folder; kits = new string[0]; kitsAt = DateTime.MinValue; }
            if (!kitsReading && DateTime.UtcNow - kitsAt > TimeSpan.FromSeconds(20))
            {
                kitsReading = true;
                Task.Run(() =>
                {
                    try
                    {
                        return new[] { false, true }.Select(w => ServerPlatform.KitDir(folder, w, Directory.Exists)).Distinct().Where(Directory.Exists)
                            .SelectMany(d => Directory.GetFiles(d, "Ask-My-Model-ServerKit-*.tar.gz")).Select(Path.GetFileName).Distinct().OrderBy(x => x, StringComparer.Ordinal).ToArray();
                    }
                    catch { return new string[0]; }
                }).ContinueWith(t => UI(() =>
                {
                    kitsReading = false; if (kitsOf != folder) { Render(); return; }
                    kitsAt = DateTime.UtcNow;
                    if (!kits.SequenceEqual(t.Result)) { kits = t.Result; Render(); }
                }));
            }
            return kits;
        }
        // (1.4.8) is the AI that plans the questions really answering: by the last call of a viewer's question (null: the local
        // AI is in use, or an older server that doesn't say)
        CardRow CloudState(Health h)
        {
            if (!h.UsesCloudAi || !h.HasActivity) return null;
            var now = DateTime.UtcNow;
            if (h.CloudFailing) return CardRow.Pill("    Its last answer", "Failed: " + CloudAi.Short(h.CloudFailedKind), Level.Notice);
            return h.CloudOkAt == null ? CardRow.Value("    Its last answer", "No question since the service started") : CardRow.Pill("    Its last answer", "Worked, " + Words.Ago(h.CloudOkAt.Value, now), Level.Ok);
        }
        // today's questions in all (numbers only; null: a server before 2.2.53)
        CardRow Today(Health h)
        {
            if (h.TodayQuestions < 0) return null;
            return CardRow.Value("Questions today", h.TodayQuestions == 0 ? "None yet" : h.TodayQuestions + " (" + h.TodayAnswered + " answered)")
                .Link("Details", () => { tabs.SelectedIndex = PageActivity; actTabs.SelectedIndex = 0; period.SelectedIndex = 0; LoadUsers(); }, "Today: " + h.TodayQuestions + " questions from " + (h.TodayPeople == 1 ? "1 person" : h.TodayPeople + " people") + ", " + h.TodayAnswered + " answered, " + h.TodayNotAnswered + " not answered, " + h.TodayFailed + " failed. Opens Activity.");
        }
        void Render()
        {
            var p = Current();
            health = snap == null ? null : snap.Health(); newer = null; if (health == null) { doVisual.Text = doVisualHome.Text = "Prepare visual"; doVisual.Detail = doVisualHome.Detail = "The question box for Power BI"; }   // (never the last server's)
            if (health == null)
            {
                // (a server never read before that didn't answer: said, not "not checked yet")
                bool off = p != null && notReached != null;
                var say = p == null ? "Add a server to get started." : off ? p.Name + " can't be reached: " + Readable.Friendly(notReached).Split('\n')[0].Trim() : "Select Refresh to read the server's state.";
                if (off) pill.Set("Not reachable", Level.Problem); else pill.Set(p == null ? "No server" : "Not checked yet", Level.Ok, true);
                warns = new List<Warning>(); notices.Set(warns); if (off) warns.Add(new Warning(Level.Problem, p.Name + " can't be reached.", "Refresh.").With("refresh", "Refresh"));   // (Home says it at the top; the bell needs it too)
                services.Set("Services", new[] { CardRow.Wrap(say) });
                healthCard.Set("Server resources", new CardRow[0]); aiCard.Set("Ask My Model resources", new CardRow[0]); address.Set("Address and visual", new CardRow[0]);
                partsNow.Set("Components", new CardRow[0]); use.Set(new ServerUse.Ring[0], "", false); linkCard.Set("Connection", p == null ? new[] { CardRow.Wrap(say) } : LinkRows(p));
                var wait = new[] { CardRow.Wrap(say) };
                aiInfo.Set("The AI", wait); reportsCard.Set("Your reports", wait); peopleCard.Set("Admins and viewers", wait); addressPage.Set("Connection", wait); updatesCard.Set("Version and updates", wait);
                me = ""; ShowChecked(); ShowAll(); return;
            }
            var h = health;
            // (1.4.2) the server says which kind it is: that corrects the type chosen when it was added
            if (p.Platform != h.Platform) { p.Platform = h.Platform; SaveProfiles(); }
            // (1.4.1) the kits for this kind of server: Releases\Linux or Releases\Windows when the folder has them
            string kitFolder = state.KitFolder ?? "";
            if (kitFolder.Length > 0) newer = Warnings.NewerKit(KitFiles(kitFolder), h.Release, h.IsWindows);
            var admin = !p.IsViewer;
            doInstallHome.Text = "Install update " + newer + "...";
            warns = Waiting(p, snap);
            if (notReached != null) warns.Insert(0, new Warning(Level.Problem, p.Name + " can't be reached now: what is shown is from " + Words.Stamp(snap.CheckedUtc, TimeZoneInfo.Local, DateTime.UtcNow) + ".", "Refresh. (" + Readable.Friendly(notReached).Split('\n')[0].Trim() + ")").With("refresh", "Refresh"));
            var worst = Warnings.Worst(warns);
            if (notReached != null) pill.Set("Not reachable", Level.Problem);
            else pill.Set(worst == Level.Problem ? "Needs attention" : worst == Level.Notice ? "Operational, with recommendations" : "Healthy", worst);
            notices.Set(notReached != null ? warns.Skip(1) : warns);   // (1.6.0) "can't be reached" is said once, at the top, with its reason and its button

            Func<Svc, Color> dot = s => notReached != null ? Ui.Grey : s == Svc.Running ? Ui.Green : s == Svc.NotSetUp || s == Svc.Unknown ? Ui.Grey : Ui.Red;
            var sv = new List<CardRow>
            {
                // (1.4.1) every row with a next step has it as a link at its end
                CardRow.Dot(h.Bridge == Svc.Running && !h.BridgeAnswers ? Ui.Red : dot(h.Bridge), "AI service", h.Bridge == Svc.Running && !h.BridgeAnswers ? "Not answering" : Health.Name(h.Bridge) + (h.BridgeVersion.Length > 0 ? ", " + h.BridgeVersion : ""))
                    .Link("Logs", () => GoLogs(0), "The AI service's log").Link("Restart", () => RestartPart("bridge"), "Restart the AI service. " + Again(), admin),
                CardRow.Dot(h.AiReachable == false ? Ui.Red : dot(h.Engine), "AI engine", Health.Name(h.Engine) + (string.IsNullOrEmpty(h.EngineVersion) ? "" : ", version " + h.EngineVersion))
                    .Link("Logs", () => GoLogs(1), "The AI engine's log").Link("Restart", () => RestartPart("ollama"), "Restart the AI engine (questions pause for a few seconds)", admin),
                // (1.2.4) on the company's own web server: that web server, not a tunnel, is the way in
                h.IsWeb ? CardRow.Dot(h.WebServer == "none" ? Ui.Red : h.WebServer.Length == 0 ? Ui.Grey : Ui.Green, "Web server", h.WebServer == "none" ? "Not running" : h.WebServer.Length == 0 ? "-" : "Running (" + (h.WebServer == "iis" ? "IIS" : h.WebServer) + ")")
                        .Link("Address", AddressWindow, "Your own domain and the web server settings for IT", admin)
                    : CardRow.Dot(dot(h.Tunnel), "Internet link", Health.Name(h.Tunnel)).Link("Restart", () => RestartPart("tunnel"), h.IsFixed ? "Restart the internet link (the fixed address stays the same)" : "Restart the internet link (a temporary address changes)", admin),
                CardRow.Value("AI model", string.IsNullOrEmpty(h.Model) ? "-" : h.Model).Link("Change", Model, "AI models: switch, download or remove", admin),
                // (1.4.3) which AI plans the questions: the local AI or a cloud AI by API key (admins change it, viewers see it)
                CardRow.Value("AI that plans questions", CloudAi.InUse(h)).Link("Change", AiEngineWindow, "The local AI, or a cloud AI (Groq, Gemini, Grok) by API key", admin),
                CloudState(h),
                Today(h),
                h.HourQuestions < 0 ? null : CardRow.Value("Answer times", h.HourShort).Link("Details", () => Msg.Info(this, "Answer times, last hour", h.HourSays), "The last hour in numbers, and what failed"),
                CardRow.Value("Signed-in users now", h.SignedIn >= 0 ? h.SignedIn.ToString(CultureInfo.InvariantCulture) : "-").Link("View", () => GoPlace(PagePeople, 0), "Who is signed in to the AI now, with today's questions"),
            };
            sv.RemoveAll(r => r == null);
            // (1.2.3) the search's embedding model, and what each report the AI has prepared knows (Full / Partial / None)
            if (h.EmbedInstalled != null)
            {
                var ss = CardRow.Pill("Smart search", h.EmbedInstalled == true ? "On" : "Missing", h.EmbedInstalled == true ? Level.Ok : Level.Notice);
                if (h.EmbedInstalled == true) ss.Link("Reports", () => GoPlace(PageReports, 0), "AI knowledge by report"); else ss.Link("Download", Model, "AI models: download the search model", admin);
                sv.Add(ss);
            }
            foreach (var k in h.Reports.OrderBy(x => x.Report, StringComparer.OrdinalIgnoreCase))
            {
                var kr = CardRow.Pill(k.Report.Length > 40 ? k.Report.Substring(0, 39) + "..." : k.Report, (k.Word == "None" ? "No" : k.Word) + " knowledge", k.Level);
                if (k.Level != Level.Ok && admin) kr.Link("Update", UpdateKnowledge, "Update report knowledge (an admin signs in to Power BI once)");
                else kr.Link("Details", () => GoPlace(PageReports, 0), "AI knowledge");
                sv.Add(kr);
            }
            if (h.Download != null) sv.Add(CardRow.Value("Model download", h.Download));
            if (h.ApiProblem != null) sv.Add(CardRow.Wrap("The AI service's details did not come back: " + Readable.Friendly(h.ApiProblem)));
            services.Set("Services", sv);

            double cpuFill; var cpu = h.Processor(out cpuFill);
            double memUsed = h.MemTotal - h.MemAvailable, memFill = h.MemTotal > 0 ? memUsed / h.MemTotal : 0, diskFill = h.DiskTotal > 0 ? 1 - h.DiskFree / h.DiskTotal : 0;
            Func<double, double, double, Color> barColor = (f, warn, bad) => f >= bad ? Ui.Red : f >= warn ? Ui.Amber : Ui.Green;
            healthCard.Set("Server resources", new[]
            {
                // (1.4.2) the owner: show which kind of server this is
                CardRow.Value("Server type", h.ServerType),
                Made(h, 0, CardRow.Bar("Memory", Words.Size(memUsed) + " used of " + Words.Size(h.MemTotal), memFill, barColor(memFill, 0.8, 0.9))),
                Made(h, 1, CardRow.Bar("Processor", cpu, cpuFill, barColor(cpuFill, 0.6, 1.0))),
                Made(h, 2, CardRow.Bar("Data disk (" + ServerPlatform.DataDisk(h) + ")", Words.Size(h.DiskTotal - h.DiskFree) + " used, " + Words.Size(h.DiskFree) + " free of " + Words.Size(h.DiskTotal), diskFill, barColor(diskFill, 0.85, 0.95))),
                CardRow.Value("Running for", Words.Duration(h.UptimeSeconds)),
            });
            // (1.1.31) Ask My Model's own share, beside the whole server (bars against the whole server's size)
            var own = AiUse.Own(h);
            var ai = new List<CardRow>();
            if (own == null || !h.HasAiUse)
            {
                ai.Add(CardRow.Wrap("This server's release (" + (Words.ReleaseVersion(h.Release) ?? "?") + ") does not report this yet: install update 2.2.30 to see the AI's own memory, processor and disk."));
                if (own != null) foreach (var x in own) ai.Add(CardRow.Value(x.Label, x.Value));
            }
            else
                foreach (var x in own)
                {
                    var row = double.IsNaN(x.Fill) ? CardRow.Value(x.Label, x.Value) : CardRow.Bar(x.Label, x.Value, x.Fill, Look.Gold);
                    if (x.Label.Trim() == "Backups") row.Link("Back up now", Backup, "Back up the settings, report knowledge and saved questions now", admin);
                    else if (x.Label.Trim().StartsWith("Logs", StringComparison.Ordinal)) row.Link("View", () => GoLogs(0), "Activity: logs and who used the AI");
                    ai.Add(row);
                }
            aiCard.Set("Ask My Model resources", ai); UseNow(h);

            var visual = Engine.LastStampUrl(eng.P.StampedDir);
            var tunnelOk = h.IsPermanent || string.IsNullOrEmpty(h.TunnelUrl) || h.TunnelUrl == h.PublicUrl;
            var hasUrl = !string.IsNullOrEmpty(h.PublicUrl);
            var ad = new List<CardRow>
            {
                CardRow.Value("Public address", hasUrl ? h.PublicUrl.Replace("https://", "") : "None yet").Link("Copy", () => CopyAddress(h.PublicUrl), "Copy the address", hasUrl).Link("Change", AddressWindow, "Address: temporary, fixed (Cloudflare) or your own domain", admin),
            };
            // (1.2.4) three kinds: Cloudflare fixed, the company's own domain on its web server, temporary
            var kind = CardRow.Pill("Address type", h.IsWeb ? "Own domain" : h.IsFixed ? "Fixed" : "Temporary", h.IsPermanent ? Level.Ok : Level.Notice);
            if (!h.IsPermanent) kind.Link("Set fixed address", AddressWindow, "A fixed address never changes: your own domain, or Cloudflare's fixed address", admin);
            ad.Add(kind);
            if (h.IsWeb) ad.Add(CardRow.Pill("Web server", h.WebServer == "none" ? "Not running" : h.WebServer.Length == 0 ? "-" : h.WebServer == "iis" ? "IIS" : h.WebServer, h.WebServer == "none" ? Level.Problem : Level.Ok));
            else
            {
                var la = CardRow.Pill("Link's address", !hasUrl ? "-" : tunnelOk ? "Matches" : "Changed", tunnelOk ? Level.Ok : Level.Problem);
                if (!tunnelOk) la.Link("Use new key", AddressWindow, "Address: use the internet link's new address", admin);
                ad.Add(la);
            }
            // (1.4.0) the visual: its type decides the step (Prepare visual on this PC, or the address typed in the visual)
            if (h.AddressVisual)
                ad.Add(CardRow.Pill("Visual", "Address typed in Format", Level.Ok).Link("Visual address", VisualAddress, "The address to type in the visual, with Copy").Link("Switch type", VisualType, "Which visual this server's reports use", admin));
            else
            {
                var vok = visual != null && hasUrl && visual.TrimEnd('/') == h.PublicUrl.TrimEnd('/');
                ad.Add(CardRow.Pill("Visual on this PC", visual == null ? "None yet" : vok ? "Matches" : "Old address", vok ? Level.Ok : Level.Notice)
                    .Link("Prepare visual", PrepareVisual, "Make the visual for this address on this PC").Link("Switch type", VisualType, "Which visual this server's reports use", admin && h.VisualMode.Length > 0));
            }
            // (1.4.1) the version, and an update waiting on this PC in the same row
            var rel = (Words.ReleaseVersion(h.Release) ?? "-") + (Words.ReleaseDay(h.Release) != null ? ", " + Words.ReleaseDay(h.Release) : "");
            if (newer != null && admin) ad.Add(CardRow.Pill("Release " + rel, newer + " available", Level.Notice).Link("Install update", InstallUpdate, "Install " + newer + " (your approval password is asked)"));
            else ad.Add(CardRow.Value("Release", rel).Link(admin ? "Updates" : "Details", () => GoPlace(PageUpdates, 0), admin ? "The page Updates" : "The version on the server"));
            // (1.2.0) who this panel is on the server (the server says it), and what only an admin needs
            var anyKey = h.HasKitKeys ? h.KitKeys.Count > 0 : !string.IsNullOrEmpty(h.KitKey);
            if (h.Who.Length > 0) ad.Add(CardRow.Value("You", h.Who + (h.IsViewer ? " (viewer)" : " (admin)") + (h.People.Length > 0 && !h.IsViewer ? ", " + Words.Many(h.People) : "")).Link("People", () => GoPlace(PagePeople, 1), "Admins and viewers"));
            if (admin)
            {
                ad.Add(CardRow.Pill("Approval key", !state.HasApproval ? "Not set up" : !anyKey ? "Not registered" : h.Trusts(state.ApprovalFingerprint) ? "Trusted" : "Not trusted",
                    !state.HasApproval || !anyKey ? Level.Notice : h.Trusts(state.ApprovalFingerprint) ? Level.Ok : Level.Problem).Link(!state.HasApproval ? "Set up" : "Manage", ApprovalKeyWindow, "The approval key and password on this PC"));
            }
            address.Set("Address and visual", ad);

            // (1.3.0) the pages' cards, in plain words
            var engineOk = h.AiReachable != false && h.Engine == Svc.Running;
            var serviceOk = h.Bridge == Svc.Running && h.BridgeAnswers;
            aiInfo.Set("The AI", new[]
            {
                CardRow.Head("Status"),
                CardRow.Pill("AI service", serviceOk ? "Healthy" : h.Bridge == Svc.Running ? "Not answering" : Health.Name(h.Bridge), serviceOk ? Level.Ok : Level.Problem),
                CardRow.Pill("AI engine", engineOk ? "Healthy" : "Unavailable", engineOk ? Level.Ok : Level.Problem),
                h.EmbedInstalled == null ? CardRow.Value("Smart search", "-") : CardRow.Pill("Smart search", h.EmbedInstalled == true ? "On" : "Missing", h.EmbedInstalled == true ? Level.Ok : Level.Notice),
                CardRow.Head("Active AI model"),
                // (1.4.3) the local AI or a cloud AI; a key saved or not (never shown); what happens when the cloud fails
                CardRow.Value("AI that plans the questions", CloudAi.InUse(h)).Link("Change", AiEngineWindow, "The local AI, or a cloud AI (Groq, Gemini, Grok) by API key", !h.IsViewer),
                CloudState(h),
                h.AiProfiles >= 0
                    ? CardRow.Value("Saved cloud AIs", h.AiProfiles == 0 ? "None yet" : h.AiProfiles + " saved (keys never shown), one in use at a time").Link(h.IsViewer ? "View" : "Manage", CloudAisWindow, "The cloud AIs saved on this server: name, AI, model, key ID; add, change, delete or switch", true)
                    : CardRow.Value("Cloud AI key", h.AiEngine.Length == 0 ? "-" : h.AiKeySet ? "Saved on the server" + (h.AiKeyId.Length > 0 ? " (key ID " + h.AiKeyId + ")" : "") + ", never shown" : "None")
                    .Link("Remove", RemoveAiKey, "Remove the cloud AI's key from the server (the local AI plans the questions again)", !h.IsViewer && h.AiKeySet),
                // (1.6.0) the last change in one line; all of them one click away
                !h.AiRecordsChanges || h.AiChanges.Count == 0 ? CardRow.Value("Last change", h.AiEngine.Length == 0 ? "Known from server version 2.2.45" : !h.AiRecordsChanges ? "Known from server version 2.2.46" : "None yet")
                    : CardRow.Value("Last change", Words.Stamp(Health.ChangeTime(h.AiChanges[0]), TimeZoneInfo.Local, DateTime.UtcNow) + ", " + h.AiChanges[0][1]).Link("Show all", () => Msg.Info(this, "Changes of the AI", string.Join(Environment.NewLine + Environment.NewLine, h.AiChanges.Select(c => Words.Stamp(Health.ChangeTime(c), TimeZoneInfo.Local, DateTime.UtcNow, true) + ", " + c[1] + Environment.NewLine + CloudAi.ChangeWords(c[2], c[3])))), "Who changed the AI, and when"),
                CardRow.Note(h.UsesCloudAi ? "The cloud AI gets the question's words and the report's field names, never data. If it fails or is slow, the local AI answers instead." : "The local AI runs on this server: nothing leaves it. A cloud AI (Change...) answers faster on a server without a graphics card."),
                CardRow.Value("Model that answers questions", string.IsNullOrEmpty(h.Model) ? "-" : h.Model).Link("Change", Model, "AI models: switch, download or remove", !h.IsViewer),
                CardRow.Value("AI engine version", string.IsNullOrEmpty(h.EngineVersion) ? "-" : h.EngineVersion),
                CardRow.Head("Settings"),
                CardRow.Value("Response time limit", AiSettings.WaitWords(AiSettings.Wait(h.AiWaitMs))).Link("Change", AiSettingsWindow, "AI settings", !h.IsViewer),
                CardRow.Value("Keep model loaded", AiSettings.ReadyWords(AiSettings.Ready(h.AiKeepReady))),
                CardRow.Value("Concurrent questions", AiSettings.TogetherWords(AiSettings.Together(h.AiTogether))),
                CardRow.Value("Queue limit", AiSettings.QueueWords(AiSettings.Queue(h.AiQueue))),
            }.Where(r => r != null));
            var rc = new List<CardRow>();
            doVisual.Text = doVisualHome.Text = h.AddressVisual ? "Visual address" : "Prepare visual"; doVisual.Detail = doVisualHome.Detail = h.AddressVisual ? "The address to type in the visual" : "The question box for Power BI";
            rc.Add(CardRow.Head("Visual for Power BI"));
            rc.Add(CardRow.Value("Visual", h.AddressVisual ? "Ask My Model, address typed in the report" : "Ask My Model (Service), address built in"));
            if (h.AddressVisual)
                rc.Add(CardRow.Pill("Server address for the visual", string.IsNullOrEmpty(h.PublicUrl) ? "None yet (Address...)" : h.PublicUrl.TrimEnd('/'), string.IsNullOrEmpty(h.PublicUrl) ? Level.Notice : Level.Ok));
            else
                rc.Add(CardRow.Pill("Visual on this PC", visual == null ? "None yet" : !string.IsNullOrEmpty(h.PublicUrl) && visual.TrimEnd('/') == h.PublicUrl.TrimEnd('/') ? "Ready for this address" : "Made for an old address",
                    visual != null && !string.IsNullOrEmpty(h.PublicUrl) && visual.TrimEnd('/') == h.PublicUrl.TrimEnd('/') ? Level.Ok : Level.Notice));
            rc.Add(CardRow.Note(h.AddressVisual
                ? "After the address changes, type the new address in each report's Ask My Model visual (Format > Connection > Server address) and publish. Visual address... shows it, with Copy."
                : "After the address changes, Prepare visual makes a new visual: import it into each report (Build (before: Visualizations) > ... > Import a visual from a file) and publish."));
            rc.Add(CardRow.Head("Your reports"));
            if (!h.Reports.Any()) rc.Add(CardRow.Wrap("No report has asked the AI yet: once someone asks in a report, it shows here with what the AI knows about it."));
            foreach (var k in h.Reports.OrderBy(x => x.Report, StringComparer.OrdinalIgnoreCase))
            {
                rc.Add(CardRow.Pill(k.Report.Length > 50 ? k.Report.Substring(0, 49) + "..." : k.Report, k.Word == "Full" ? "Ready" : k.Word == "Partial" ? "Partial" : "Field list only", k.Level));
                if (k.Missing.Length > 0) rc.Add(CardRow.Wrap("    Missing: " + k.Missing + ". Answers stay safe but are asked back more often." + (k.Missing.Contains("formula") && !p.IsViewer ? " Fix: Update report knowledge..." : "")));
                if (k.SearchWords.Length > 0 && k.SearchWords != "Search ready") rc.Add(CardRow.Value("    Its search", k.SearchWords));
            }
            reportsCard.Set("Your reports", rc);
            linkCard.Set("Connection", LinkRows(p));
            FillSignedNow(h);
            FillAccess();
            var ap = new List<CardRow>
            {
                CardRow.Head("Web address"),
                CardRow.Value("Web address", string.IsNullOrEmpty(h.PublicUrl) ? "none yet" : h.PublicUrl.Replace("https://", "")).Link("Copy", () => CopyAddress(h.PublicUrl), "Copy the address", !string.IsNullOrEmpty(h.PublicUrl)),
                CardRow.Pill("Kind of address", h.IsWeb ? "Your own domain" : h.IsFixed ? "Fixed (Cloudflare)" : "Temporary (changes on restart)", h.IsPermanent ? Level.Ok : Level.Notice),
            };
            if (h.IsWeb) ap.Add(CardRow.Pill("Your web server", h.WebServer == "none" ? "Not running" : h.WebServer.Length == 0 ? "-" : "Running", h.WebServer == "none" ? Level.Problem : Level.Ok));
            ap.Add(CardRow.Head("Approval key")); if (p.IsViewer) ap.Add(CardRow.Wrap("A viewer needs no approval key: only admins change something on the server."));
            if (!p.IsViewer) ap.Add(CardRow.Pill("Approval key (approves every change)", !state.HasApproval ? "Not set up on this PC" : !anyKey ? "Not registered on this server" : h.Trusts(state.ApprovalFingerprint) ? "Trusted by the server" : "Not trusted",
                !state.HasApproval || !anyKey ? Level.Notice : h.Trusts(state.ApprovalFingerprint) ? Level.Ok : Level.Problem));
            ap.Add(CardRow.Note("Every connection is encrypted. Only the fixed actions of Ask My Model can be run from this panel, and each is written to the server's log."));
            addressPage.Set("Connection", ap);
            var up = new List<CardRow>
            {
                CardRow.Head("Version"),
                CardRow.Value("Version on the server", (Words.ReleaseVersion(h.Release) ?? "-") + (Words.ReleaseDay(h.Release) != null ? ", installed " + Words.ReleaseDay(h.Release) : "")),
                CardRow.Pill("Available update", newer != null ? newer + " (select Install update...)" : "None", newer != null ? Level.Notice : Level.Ok),
                // (1.4.4) the Node.js the AI service runs on, and the approved LTS line; Upgrade (admins, Linux servers)
                CardRow.Pill("Node.js version", h.NodeVersion.Length == 0 ? "-" : h.NodeVersion + (h.NodeApproved.Length > 0 ? "   ·   approved: " + h.NodeApproved + " LTS" : ""), h.NodeBehind ? Level.Notice : Level.Ok)
                    .Link("Upgrade", UpgradeNode, "The newest Node.js of the approved LTS line, checked; if the AI service doesn't respond, the previous version is restored", !p.IsViewer && h.NodeApproved.Length > 0 && h.Platform != "windows"),
                h.HasBackupInfo ? CardRow.Value("Previous version", h.PreviousRelease.Length == 0 ? "No earlier version on the server" : Words.ReleaseVersion(h.PreviousRelease) + (Words.ReleaseDay(h.PreviousRelease) != null ? ", installed " + Words.ReleaseDay(h.PreviousRelease) : "")) : null,
                CardRow.Note("Install update... sends a signed update and the server checks it before installing; if the new version doesn't respond, the server rolls back automatically. Roll back restores the previous version."),
                CardRow.Head("Backups"),
                h.HasBackupInfo ? CardRow.Pill("Last backup", h.LastBackup == null ? "None yet" : Words.Stamp(h.LastBackup.Value, TimeZoneInfo.Local, DateTime.UtcNow) + " (" + Words.Ago(h.LastBackup.Value, DateTime.UtcNow) + ")",
                    h.LastBackup == null || (snap.CheckedUtc - h.LastBackup.Value).TotalDays >= 8 ? Level.Notice : Level.Ok) : null,
                h.HasBackupInfo ? null : CardRow.Wrap("This server does not report its backups yet."),
                CardRow.Value("Kept on the server", "The newest 14"),
                CardRow.Note("A backup contains the settings and keys, report knowledge, pinned questions, and panel users. Store a copy in another location."),
            };
            updatesCard.Set("Version and updates", up.Where(r => r != null));
            RenderHome(h, admin);
            me = h.Who.Length > 0 ? h.Who + (h.IsViewer ? " (viewer)" : "") : ""; ShowChecked(); ShowAll();
        }
        void ShowAll() { BellCount(); rail.Count(PageHome, notReached != null ? 1 : warns.Count(w => w.Level == Level.Problem)); top.Invalidate(); ShowPage(); ShowSide(); }
        static IEnumerable<CardRow> LinkRows(ServerProfile p) { return new[] { CardRow.Value("Server", p.Host + (p.SshPort == 22 ? "" : ", port " + p.SshPort)), CardRow.Value("Server type", p.IsWindows ? "Windows" : "Linux"), CardRow.Value("Your role", p.IsViewer ? "Viewer: you can look" : "Admin"), CardRow.Pill("Connection", "Encrypted", Level.Ok) }; }

        // ------------------------------------------------------------------------------------------------ Home (1.5.0)
        // the sentence at the top: how the server is, and the next step
        void HeroNow()
        {
            var p = Current(); if (p == null) { hero.Set("Welcome to Ask My Model", "Add a server to get started.", Level.Ok, true, null, null, Ico.Home); return; }
            if (health == null)
            {
                if (notReached != null) hero.Set(p.Name + " can't be reached", Readable.Friendly(notReached).Split('\n')[0].Trim(), Level.Problem, false, "Try again", RefreshStatus);
                else hero.Set("Let's see how " + p.Name + " is doing", "Select Load to view the log.", Level.Ok, true, "Refresh", RefreshStatus);
                return;
            }
            var facts = p.Name + "   \u00b7   " + health.ServerType + "   \u00b7   checked " + Words.Ago(snap.CheckedUtc, DateTime.UtcNow);
            if (notReached != null) { hero.Set(p.Name + " can't be reached", "What you see below is from " + Words.Stamp(snap.CheckedUtc, TimeZoneInfo.Local, DateTime.UtcNow) + ". " + Readable.Friendly(notReached).Split('\n')[0].Trim(), Level.Problem, false, "Try again", RefreshStatus); return; }
            var bad = warns.Count(w => w.Level == Level.Problem);
            if (bad > 0) hero.Set(bad == 1 ? "1 issue requires attention" : bad + " issues require attention", facts, Level.Problem, false);
            else if (warns.Count > 0) hero.Set("Operational, " + (warns.Count == 1 ? "1 recommendation" : warns.Count + " recommendations"), facts, Level.Notice, false);
            else hero.Set("All systems operational", facts, Level.Ok, false);
        }
        void RenderHome(Health h, bool admin)
        {
            var now = DateTime.UtcNow; var off = notReached != null;
            var backupOld = h.HasBackupInfo && (h.LastBackup == null || (snap.CheckedUtc - h.LastBackup.Value).TotalDays >= 8);
            Action users = () => { tabs.SelectedIndex = PageActivity; actTabs.SelectedIndex = 0; period.SelectedIndex = 0; LoadUsers(); };
            numbers.Set(new[]
            {
                new Numbers.One { Value = h.TodayQuestions < 0 ? "-" : h.TodayQuestions.ToString(CultureInfo.InvariantCulture), Label = h.TodayQuestions == 1 ? "question today" : "questions today", Tip = h.TodayQuestions < 0 ? "Known from server version 2.2.53" : h.TodayAnswered + " answered, from " + (h.TodayPeople == 1 ? "1 person" : h.TodayPeople + " people") + ". Who used the AI today", Act = users },
                new Numbers.One { Value = h.SignedIn >= 0 ? h.SignedIn.ToString(CultureInfo.InvariantCulture) : "-", Label = h.SignedIn == 1 ? "active user" : "active users", Tip = "Who is signed in to the AI now", Act = () => GoPlace(PagePeople, 0) },
                h.HourQuestions >= 0 ? new Numbers.One { Value = h.HourQuestions == 0 || double.IsNaN(h.HourHalfMs) ? "-" : (h.HourHalfMs / 1000).ToString("0.0", CultureInfo.InvariantCulture) + " s", Label = "median response time", Tip = h.HourSays, Act = () => Msg.Info(this, "Answer times, last hour", h.HourSays) }
                    : new Numbers.One { Value = h.UsesCloudAi ? "Cloud AI" : "Local AI", Label = "reads the questions", Tip = "The AI, its models and settings", Act = () => GoPlace(PageAi, 1) },
                new Numbers.One { Value = !h.HasBackupInfo ? "-" : h.LastBackup == null ? "None" : Words.Ago(h.LastBackup.Value, now).Replace(" ago", ""), Label = "since last backup", Level = backupOld ? Level.Notice : Level.Ok, Tip = !h.HasBackupInfo ? "Not reported by this server" : h.LastBackup == null ? "Make the first one" : Words.Stamp(h.LastBackup.Value, TimeZoneInfo.Local, now), Act = () => GoPlace(PageUpdates, 1) },
            });
            // the parts a question passes, one light each; what there is to know and to do about each opens on the right
            var known = h.Reports.Count(k => k.Level == Level.Ok); var hasUrl = !string.IsNullOrEmpty(h.PublicUrl); var moved = !h.IsPermanent && !string.IsNullOrEmpty(h.TunnelUrl) && h.TunnelUrl != h.PublicUrl;
            var linkOff = h.IsWeb ? h.WebServer == "none" : h.Tunnel == Svc.Stopped || h.Tunnel == Svc.Failed; var cloudBad = h.UsesCloudAi && h.HasActivity && h.CloudFailing; var serviceOk = h.Bridge == Svc.Running && h.BridgeAnswers; var engineOk = h.AiReachable != false && h.Engine == Svc.Running;
            Func<Level, Color> light = l => off ? Ui.Grey : Ui.Of(l); double cpuFill; var cpu = h.Processor(out cpuFill); double used = h.MemTotal - h.MemAvailable, mem = h.MemTotal > 0 ? used / h.MemTotal : double.NaN, disk = h.DiskTotal > 0 ? 1 - h.DiskFree / h.DiskTotal : double.NaN;
            Func<double, double, double, int> lv = (f, warn, high) => double.IsNaN(f) || f < warn ? 0 : f >= high ? 2 : 1; var full = new[] { lv(mem, 0.8, 0.9), lv(cpuFill, 0.6, 1.0), lv(disk, 0.85, 0.95) }.Max(); var aiCpu = h.HasAiUse ? h.CpuShare(h.AiCpuMs) : double.NaN;
            var svc = CardRow.Dot(light(serviceOk ? Level.Ok : Level.Problem), "AI service", serviceOk ? "Healthy" : h.Bridge == Svc.Running ? "Not answering" : Health.Name(h.Bridge)).Fact("Version", h.BridgeVersion).Fact("The last hour", h.HourQuestions < 0 ? "" : h.HourSays)
                .Link("Restart", () => RestartPart("bridge"), "Questions pause for a moment", admin).Link("Logs", () => GoLogs(0), "The AI service's log"); svc.Icon = Ico.Chat;
            var eng_ = CardRow.Dot(light(engineOk ? Level.Ok : Level.Problem), h.UsesCloudAi ? "Local AI engine" : "AI engine", engineOk ? "Healthy" : h.Engine == Svc.Running ? "Not answering" : Health.Name(h.Engine)).Fact("Model", h.Model).Fact("Version", h.EngineVersion).Fact("Reads the questions", CloudAi.InUse(h))
                .Link("Restart", () => RestartPart("ollama"), "Questions pause for a few seconds", admin).Link("Change the model", Model, "Switch, download or remove", admin).Link("Logs", () => GoLogs(1), "The AI engine's log"); eng_.Icon = Ico.Robot;
            CardRow cloud = null; if (h.UsesCloudAi) { cloud = CardRow.Dot(light(cloudBad ? Level.Notice : Level.Ok), "Cloud AI", cloudBad ? "Failing, the local AI helps" : "In use").Fact("Which", CloudAi.InUse(h)).Fact("Last error", cloudBad ? CloudAi.Short(h.CloudFailedKind) : "").Link("Change", AiEngineWindow, "The local AI, or a cloud AI by API key", admin); cloud.Icon = Ico.Cloud; }
            var web = CardRow.Dot(light(!hasUrl || linkOff || moved ? Level.Problem : h.IsPermanent ? Level.Ok : Level.Notice), "Web address", !hasUrl ? "None yet" : linkOff ? (h.IsWeb ? "Web server is off" : "Internet link is off") : moved ? "Changed" : h.IsPermanent ? "Healthy" : "Temporary").Fact("Address", h.PublicUrl).Fact("Kind", h.IsWeb ? "Your own domain" : h.IsFixed ? "Fixed (Cloudflare)" : "Temporary: it changes on a restart")
                .Link("Copy the address", () => CopyAddress(h.PublicUrl), "", hasUrl).Link(h.IsPermanent ? "Change" : "Set fixed address", AddressWindow, "Temporary, Cloudflare or your own domain", admin).Link("Restart the internet link", () => RestartPart("tunnel"), h.IsFixed ? "The fixed address stays the same" : "A temporary address changes", admin && !h.IsWeb).Link("Logs", () => GoLogs(2), "The internet link's log", !h.IsWeb && admin); web.Icon = Ico.Globe;
            var reps = CardRow.Dot(off || h.Reports.Count == 0 ? Ui.Grey : light(known == h.Reports.Count ? Level.Ok : Level.Notice), "Reports", h.Reports.Count == 0 ? "Nobody has asked yet" : known == h.Reports.Count ? known + (known == 1 ? " report ready" : " reports ready") : known + " of " + h.Reports.Count + " ready"); reps.Icon = Ico.Report;
            foreach (var k in h.Reports.OrderBy(x => x.Level == Level.Ok).ThenBy(x => x.Report, StringComparer.OrdinalIgnoreCase).Take(8)) reps.Fact(k.Report, k.Word == "Full" ? "Ready" : k.Word == "Partial" ? "Partial" : "Field list only"); reps.Link("View reports", () => GoPlace(PageReports, 0)).Link("Update report knowledge", UpdateKnowledge, "After a report's model was changed", admin);
            var srv = CardRow.Dot(light(full == 2 ? Level.Problem : full == 1 ? Level.Notice : Level.Ok), "Server", full == 2 ? "Low on resources" : full == 1 ? "High load" : "Healthy").Fact("Memory", double.IsNaN(mem) ? "" : Words.Size(used) + " of " + Words.Size(h.MemTotal) + (h.HasAiUse ? ", Ask My Model " + Words.Size(h.AiMemory) : "")).Fact("Processor", cpu == "-" ? "" : cpu + (double.IsNaN(aiCpu) ? "" : ", Ask My Model " + (aiCpu < 0.005 ? "under 1" : Math.Round(aiCpu * 100).ToString("0", CultureInfo.InvariantCulture)) + "% now"))
                .Fact("Disk", double.IsNaN(disk) ? "" : Words.Size(h.DiskFree) + " free of " + Words.Size(h.DiskTotal) + (h.HasAiUse ? ", Ask My Model " + Words.Size(h.AiDisk) : "")).Fact("Running for", h.UptimeSeconds > 0 ? Words.Duration(h.UptimeSeconds) : "").Fact("Kind", h.ServerType).Link("Health report", SaveReport, "The server's state as a file", admin).Link("Technical details", TechnicalDetails, "Everything as the server said it"); srv.Icon = Ico.Server;
            partsNow.Set("Components", new[] { svc, cloud, eng_, web, reps, srv });
            HeroNow();
        }

        // ------------------------------------------------------------------------------------------------ busy, words
        // While an action runs the server cannot be changed (the picker is off) and the window cannot close, so the
        // action, its result and its history line all stay with the server it started on (security review).
        ServerProfile busyOn; float runAt;
        void Busy(bool on, string text, bool reading = false)
        {
            // (1.6.0) an action shows itself at the bottom right while it runs; reading the state turns the Refresh button's icon
            if (on && !reading) toasts.Working(text); else if (!on) toasts.Finished(); Look.Busy(refresh, on && reading);
            busy = on; if (on) Motion.Loop(bar, "run", t => { runAt = t; bar.Invalidate(new Rectangle(0, bar.Height - S(3), bar.Width, S(3))); }); else { Motion.Stop(bar, "run"); bar.Invalidate(); } refresh.Enabled = !on; pick.Enabled = !on; logSource.Enabled = !on;
            busyOn = on ? Current() : null;
            if (text != null) Say(text, Level.Ok); if (!on && IsHandleCreated) BeginInvoke((Action)ReadAccess);   // (it waited for this)
        }
        void Say(string text, Level l)
        {
            var other = footer.Text != text; footer.Text = text; footer.ForeColor = l == Level.Ok ? Ui.Grey : Ui.Of(l);
            if (other && l == Level.Problem && footer.IsHandleCreated) { footer.AccessibleRole = AccessibleRole.Alert; ((Control.ControlAccessibleObject)footer.AccessibilityObject).NotifyClients(AccessibleEvents.SystemAlert); }   // (1.6.5: a screen reader says it at once)
        }
        void UI(Action a) { if (IsDisposed) return; if (InvokeRequired) BeginInvoke(a); else a(); }
        // what the server said, without its "ERROR:" prefix and the masker's job done
        static string Plain(string text)
        {
            var lines = Masker.Mask(text ?? "").Replace("\r", "").Split('\n').Select(x => x.Trim()).Where(x => x.Length > 0).Select(x => x.StartsWith("ERROR: ", StringComparison.Ordinal) ? x.Substring(7) : x).ToList();
            return lines.Count == 0 ? "" : string.Join(Environment.NewLine, lines.Take(12));
        }
        void Record(string action, string given, bool ok, string note) { ServerLink.AddHistory(eng.P, busyOn ?? Current(), action, given, ok, note); if (tabs.SelectedIndex == PageActivity) LoadHistory(); }

        // ------------------------------------------------------------------------------------------------ approval
        // Risky actions: the approval password when the approval key is set up (each time); a plain confirmation until
        // then (the warning says it is not set up). Locked (refused) when the panel's approval file can't be read, or
        // when the server already trusts an approval key but this PC has none: a deleted or damaged file never turns
        // the lock off. False when the owner cancels or the password is wrong.
        // (The lock is the panel's: the panel's SSH key itself can run these actions. What the server enforces is that
        // updates must be approved with the key it trusts.)
        string Locked()
        {
            return state.Unreadable ? "This PC's approval file (config\\servers\\panel.txt) can't be read."
                : !state.HasApproval && health != null && (health.HasKitKeys ? health.KitKeys.Count > 0 : !string.IsNullOrEmpty(health.KitKey)) ? Current().Name + " trusts an approval key, but this PC has none." : null;
        }
        // (1.6.5) opening the key takes some seconds on purpose (600,000 rounds): said, and the window doesn't stand still
        string OpenKey(IWin32Window owner, string password) { return Wait(owner, "Checking the password...", () => ServerLink.OpenApprovalKey(state, password)); }
        bool Approve(string what, string action, string given)
        {
            var locked = Locked();
            if (locked != null)
            {
                Record(action, given, false, "refused here: risky actions are locked");
                Msg.Warning(this, "Ask My Model", locked + " Risky actions are locked." + Environment.NewLine + Environment.NewLine + "Set up the approval key again (Approval key...); a server that trusts another key must be given the new one at the server: " + ServerPlatform.AccessTool(health, "kit-key") + ".");
                return false;
            }
            if (!state.HasApproval)
                return Msg.Confirm(this, "Ask My Model", what + Environment.NewLine + Environment.NewLine + "(Set up the approval key to protect this with a password: Approval key...)", Finished.Verb(action, given), "Cancel", false);
            var pw = Password("Approve", what + Environment.NewLine + Environment.NewLine + "Approval password:", false, Finished.Verb(action, given));
            if (pw == null) return false;
            if (OpenKey(this, pw) != null) return true;
            Record(action, given, false, "refused here: wrong approval password");
            Msg.Warning(this, "Ask My Model", "Incorrect approval password. Nothing was done.");
            return false;
        }
        // one action on the server, recorded, then the state read again
        // (onDone: run after a successful action once the state was read again, e.g. offer to prepare the visual)
        // (then: the next approved change, sent at once when this one worked. 1.6.5: it waited for the state to be read, and was dropped without a word
        // when the AI service was still starting)
        void Run(string title, string action, string[] args, string given, Action onDone = null, Action then = null)
        {
            if (!Free()) return;
            var l = Link(); if (l == null) return;
            Busy(true, Finished.Running(title, action, given, Current().Name) + "...");
            Task.Run(() => l.Act(action, args, null, 30 * 60 * 1000)).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var ok = !t.IsFaulted && t.Result.Item1 == 0;
                var text = t.IsFaulted ? t.Exception.GetBaseException().Message : Plain(t.Result.Item2);
                Record(action, given, ok, text);
                var done = Finished.Words(title, action, given); Say(ok ? done + "." : text.Contains(ServerRules.Lost) ? title + ": no answer came. It may still be running." : title + " didn't work. " + text.Split('\n')[0], ok ? Level.Ok : Level.Problem);
                // (1.6.0) done: said at the bottom right, nothing to click away. It didn't work: a window, because something has to be read
                if (ok) toasts.Done(done, text.Length > 0 ? "Server response" : null, () => Msg.Said(this, true, title, "Done." + Environment.NewLine + Environment.NewLine + text));
                else Msg.Said(this, false, title, "It did not work." + (text.Length > 0 ? Environment.NewLine + Environment.NewLine + text : ""));
                if (ok && then != null) then(); else RefreshStatus(ok ? onDone : null);
            }));
        }
        // after the public address changed: the visual must be made for the new one (asked, on this PC only)
        void OfferVisual()
        {
            if (health != null && health.AddressVisual)
            { if (Msg.Confirm(this, "Ask My Model", "The public address changed: type the new address in each report's Ask My Model visual (Format > Connection > Server address). Show it now?", "Show the address", "Later", false)) VisualAddress(); }
            else if (Msg.Confirm(this, "Ask My Model", "The public address changed. Prepare the visual for it now? (Then import it into each report and publish.)", "Prepare visual", "Later", false)) PrepareVisual();
        }

        // ------------------------------------------------------------------------------------------------ actions
        void Restart()
        {
            if (!Free()) return;
            // (1.2.4) on the company's own web server there is no tunnel to restart (IT looks after that web server)
            var which = Choose("Restart which part of " + Current().Name + "?", health != null && health.IsWeb ? new[] { "AI service", "AI engine" } : new[] { "AI service", "AI engine", "Internet link" },
                new[] { "Processes questions and retrieves data. Restart it if no one receives answers.", "Runs the AI model. Restart it if responses are slow or fail.", "Connects reports to the server. Restart it if reports can't connect." }, "Restart");
            if (which == null) return;
            RestartPart(which == "AI service" ? "bridge" : which == "AI engine" ? "ollama" : "tunnel");
        }
        // ---------------------------------------------------------------- (1.2.0) people: admins and viewers
        // An admin sees who may use this server, adds a person from the access request they sent (their public keys)
        // and removes people. Adding and removing are approved with the admin's approval password: the server checks
        // that signature (kit 2.2.31) and refuses without it, whatever sends the request.
        // (1.7.0) on the page People itself, a row for each person, with the details and Remove on the right (a window of its own before)
        List<Person> people; string accessOf, accessSays = "";
        void FillAccess()
        {
            var p = Current(); var h = health; if (p == null || h == null) return; var about = CardRow.Note("Admins can install updates, change the address, restart services, and manage people. Each admin has their own approval password. Viewers have read-only access to health, logs, and usage.");
            if (p.IsViewer || people == null) { peopleCard.Set("Admins and viewers", new[] { CardRow.Value("You", h.Who.Length > 0 ? h.Who + (h.IsViewer ? " (viewer: you can look)" : " (admin: full control)") : "-"), CardRow.Value("On this server", h.People.Length > 0 ? Words.Many(h.People) : "-"), p.IsViewer || accessSays.Length == 0 ? null : CardRow.Wrap(accessSays), about }); return; }
            var l = new List<CardRow>();
            foreach (var admin in new[] { true, false })
            {
                var some = people.Where(x => (x.Role == "admin") == admin).ToList(); l.Add(CardRow.Head(admin ? "Admins" : "Viewers")); if (admin) l.Add(about); if (some.Count == 0) l.Add(CardRow.Wrap(admin ? "No admin yet." : "No viewers."));
                foreach (var x in some)
                {
                    DateTime t; var added = DateTime.TryParse(x.Added, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out t) ? Words.Stamp(t, TimeZoneInfo.Local, DateTime.UtcNow) : x.Added; var who = x; var noKey = admin && x.ApprovalFp == "-"; var you = x.Name == h.Who ? ", you" : "";
                    var r = admin ? CardRow.Pill(x.Name, (noKey ? "Admin, no approval key" : "Admin") + you, noKey ? Level.Notice : Level.Ok) : CardRow.Value(x.Name, "Viewer" + you); r.Face = true;
                    l.Add(r.Fact("Permissions", admin ? "Everything on this server" + (noKey ? ", once their approval key is set up" : "") : "View health, logs, and usage").Fact("Added", added).Fact("Added by", x.By).Fact("Panel key", x.PanelFp).Fact("Approval key", admin && !noKey ? x.ApprovalFp : "").Link("Remove...", () => { if (Free()) RemovePerson(who); }, "They lose access to this server immediately"));
                }
            }
            peopleCard.Set("Admins and viewers", l);
        }
        // the list is read when an admin opens that page, and again at every visit and with Refresh (not by Live: it seldom changes)
        void ReadAccess()
        {
            var p = Current(); if (tabs.SelectedIndex != PagePeople || at[PagePeople] != 1) { accessOf = null; return; }
            if (IsDisposed || busy || p == null || p.IsViewer || health == null || notReached != null || accessOf == p.Name || OwnedForms.Any(x => x.Visible)) return;   // (never behind an open window: what follows it would wait for this)
            accessOf = p.Name; var l = Link(); if (l == null) return; accessSays = "Reading who may use " + p.Name + "..."; Busy(true, accessSays, true);
            Task.Run(() => l.Act("access-list", null, null, 30000)).ContinueWith(t => UI(() =>
            {
                Busy(false, null); var ok = !t.IsFaulted && t.Result.Item1 == 0; if (Current() != p) return;
                var why = ok ? "" : Plain(t.IsFaulted ? t.Exception.GetBaseException().Message : t.Result.Item2); people = ok ? Access.ParseList(t.Result.Item2) : null; accessSays = ok ? "" : "The list could not be read: " + why.Split('\n')[0].Trim() + (why.Contains("not an action") ? " (install server update 2.2.31 first)" : "");
                Say(ok ? Words.Many(people.Count(x => x.Role == "admin"), "admin") + ", " + Words.Many(people.Count(x => x.Role != "admin"), "viewer") + " on " + p.Name + "." : accessSays, ok ? Level.Ok : Level.Problem); FillAccess(); ShowPage();
            }));
        }
        string HostFp() { var hk = (Current().HostKeyLine ?? "").Split(' '); return hk.Length >= 3 ? ServerLink.Fingerprint(hk[1] + " " + hk[2]) : null; }
        // one signed change: the input, then the signature of the message, on standard input (a private temp file, wiped). null: cancelled
        // (the approval names this server, by the host key the panel pinned, and the time: see Access.AddMessage)
        Tuple<int, string> SignedAct(string action, string[] args, Func<string, string> input, Func<string, string, string> message, string what)
        {
            var p = Current(); var l = Link(); if (l == null) return null; var hostFp = HostFp();
            if (hostFp == null) return Tuple.Create(-1, "This server's fingerprint is not confirmed here: open Server settings... and Check and save first.");
            if (!state.HasApproval || state.Unreadable) { Msg.Info(this, "Ask My Model", "Set up your approval key first (Security > Approval key): the server accepts a change of people only when it is approved with it."); return null; }
            var pw = Password("Approve", what + Environment.NewLine + Environment.NewLine + "Approval password:", false); if (pw == null) return null;
            var key = OpenKey(this, pw); if (key == null) { Msg.Warning(this, "Ask My Model", "Incorrect approval password. Nothing was sent."); return null; }
            string work = null;
            try
            {
                return Wait(this, "Sending the approved change to " + p.Name + "...", () =>
                {
                    work = ServerLink.NewWorkDir();
                    var now = Access.Now(DateTime.UtcNow);
                    var m = Path.Combine(work, "m"); File.WriteAllText(m, message(hostFp, now), new UTF8Encoding(false));
                    var s = Path.Combine(work, "s"); ServerLink.SignKit(key, m, s);
                    return l.ActText(action, args, input(now) + File.ReadAllText(s), 60000);
                });
            }
            catch (Exception e) { return Tuple.Create(-1, e.Message); }
            finally { key = null; if (work != null) ServerLink.WipeDir(work); }
        }
        void PersonDone(string action, string title, string given, Tuple<int, string> r, string done, string link, Action act)
        {
            var ok = r.Item1 == 0; var text = Plain(r.Item2); Record(action, given, ok, text); Say(ok ? done + "." : title + " didn't work. " + text.Split('\n')[0], ok ? Level.Ok : Level.Problem);
            if (ok) toasts.Done(done, link, act); else Msg.Said(this, false, title, "It did not work." + Environment.NewLine + Environment.NewLine + text);
            accessOf = null; ReadAccess();
        }
        void AddPerson()
        {
            if (!Free()) return;
            var p = Current(); if (p == null || p.IsViewer) return;
            var text = Ask("Add a person", "Paste the access request the new person sent you (it starts with \"" + Access.Header + "\").", Copied().Contains(Access.Header) ? Copied() : "", true);
            if (text == null) return;
            string why; var req = Access.ParseRequest(text, out why);
            if (req == null) { Msg.Info(this, "Ask My Model", why); return; }
            var name = Ask("Add a person", "Their name on this server (small letters, digits, dot, dash or underscore). They asked for: " + (req.Role == "admin" ? "Admin (full control)" : "Viewer (watch only)") + ".", req.Name, false);
            if (name == null) return;
            if (!Access.ValidName(name.ToLowerInvariant())) { Msg.Info(this, "Ask My Model", "The name must be 2 to 32 small letters, digits, dot, dash or underscore, starting with a letter."); return; }
            req.Name = name.ToLowerInvariant();
            if (req.Role == "admin")
            {
                var c = Msg.Choose(this, "Make " + req.Name + " an admin?", "Admins have full control: updates, the address, restarts, and adding or removing people. A viewer can only look (health, logs, users).", "Make admin", "Add as viewer", "Cancel");
                if (c == null || c == "Cancel") return;
                if (c == "Add as viewer") { req.Role = "viewer"; req.ApprovalKey = "-"; }
            }
            // (security review) the admin compares the key's fingerprint with the person, before approving: a request
            // changed on its way (e-mail, chat) would show another fingerprint than the one their panel shows
            var what = "Add " + req.Name + " as " + (req.Role == "admin" ? "an ADMIN (full control)" : "a viewer (watch only)") + " on " + p.Name + "?" + Environment.NewLine + Environment.NewLine
                + "Their panel key: " + (ServerLink.Fingerprint(req.PanelKey) ?? "?") + (req.Role == "admin" ? Environment.NewLine + "Their approval key: " + (ServerLink.Fingerprint(req.ApprovalKey) ?? "?") : "") + Environment.NewLine
                + "Ask " + req.Name + " to read the same from their panel (it shows it when they copy the request) before you approve.";
            var r = SignedAct("access-add", new[] { req.Role, req.Name }, now => Access.AddInput(req, now), (fp, now) => Access.AddMessage(req, fp, now), what); if (r == null) return;
            PersonDone("access-add", "Add a person", req.Role + " " + req.Name, r, req.Name + " can use " + p.Name + " now. Send them its details", "Copy the server's details", CopyDetails);
        }
        void RemovePerson(Person x)
        {
            var p = Current(); if (p == null || p.IsViewer || people == null) return;
            if (x.Role == "admin" && people.Count(y => y.Role == "admin") < 2) { Msg.Warning(this, "The last admin stays", x.Name + " is the last admin on " + p.Name + ". Add another admin first: a server always keeps at least one person who can manage it."); return; }
            // (1.3.0) said plainly first: what removing this person means
            if (!Msg.ConfirmRemove(this, x.Name + " (" + (x.Role == "admin" ? "admin" : "viewer") + ")", "They lose access to " + p.Name + " immediately, and any panel they have open is disconnected." + (x.Role == "admin" ? " Their approval key is no longer trusted for updates." : ""), true, "Remove " + x.Name)) return;
            var r = SignedAct("access-remove", new[] { x.Name }, now => Access.RemoveInput(now), (fp, now) => Access.RemoveMessage(x.Name, fp, now), "Remove " + x.Name + " (" + x.Role + ") from " + p.Name + "? Their open connection ends."); if (r == null) return;
            PersonDone("access-remove", "Remove a person", x.Role + " " + x.Name, r, x.Name + " is removed from " + p.Name, null, null);
        }
        void CopyDetails()
        {
            var p = Current(); if (p == null) return;
            var text = "Ask My Model server details" + Environment.NewLine + "Address: " + p.Host + Environment.NewLine + "SSH port: " + p.SshPort.ToString(CultureInfo.InvariantCulture)
                + Environment.NewLine + "Bridge port: " + p.BridgePort.ToString(CultureInfo.InvariantCulture) + Environment.NewLine + "Server fingerprint: " + (HostFp() ?? "-")
                + Environment.NewLine + "In your Ask My Model Server Panel: Add a server, fill these in, choose your access (Viewer or Admin), make your key, copy the access request and send it to me. When I have added you, paste the fingerprint and select Check and save.";
            try { Clipboard.SetText(text); Say("Server details copied. They contain no secrets.", Level.Ok); toasts.Done("Server details copied"); } catch (Exception e) { Say(e.Message, Level.Problem); }
        }

        // (1.7.0) which server runs what, and which update file is the one for it (Updates > All servers), each as it was last checked
        List<Rows> AllVersions()
        {
            return new Rows().Set("All servers", list.Select(p =>
            {
                var s = p.Name == selected ? snap : ServerLink.LoadSnapshot(eng.P, p.Name); var h = s == null ? null : s.Health(); var win = h == null ? p.IsWindows : h.IsWindows; var has = h == null ? null : Words.ReleaseVersion(h.Release); var kit = h == null || string.IsNullOrEmpty(state.KitFolder) ? null : Warnings.NewerKit(KitFiles(state.KitFolder), h.Release, win); var name = p.Name;
                return (h == null ? CardRow.Value(name, "Not checked yet") : CardRow.Pill(name, (has ?? "-") + (kit == null ? "" : ", " + kit + " is waiting"), kit == null ? Level.Ok : Level.Notice)).Fact("Server type", win ? "Windows" : "Linux").Fact("Version on the server", has).Fact("Its update file", ServerPlatform.KitPattern(win).Replace("*", kit ?? "<version>")).Fact("On this PC", h == null ? "" : kit != null ? "Version " + kit + " is waiting for it" : "Nothing newer").Fact("Last checked", s == null ? "" : Words.Ago(s.CheckedUtc, DateTime.UtcNow)).Fact("Your access", p.IsViewer ? "Viewer: an admin installs it" : "Admin")
                    .Link("Open this server", () => { if (!Free()) return; pick.SelectedItem = name; GoPlace(PageUpdates, 0); }, "Its own page, where its update is installed", name != selected);
            }).Concat(new[] { CardRow.Note("Each server is updated by itself, from its own page: choose the server, then Install update... The panel offers only files for that kind of server, a Linux server refuses a Windows update and the other way round, and the others keep running as they are.") })).Parts();
        }
        // what an update does, said before the password: on which server, what runs there now
        string UpdateWords(string kit) { var v = ServerPlatform.KitVersion(kit); var now = health == null ? null : Words.ReleaseVersion(health.Release); Version a, b; var older = Version.TryParse(v ?? "", out a) && Version.TryParse(now ?? "", out b) && a < b; return now == null ? "" : Current().Name + " runs " + now + " now" + (now == v ? ", the same version." : older ? ": this one is OLDER." : "."); }

        // ---------------------------------------------------------------- (1.7.1) Ask My Model and the rest of the server, for memory (0), processor (1) and disk (2)
        static string Pct(double v) { return double.IsNaN(v) ? "" : v > 0 && v < 0.005 ? "under 1%" : Math.Round(Math.Max(0, v) * 100).ToString("0", CultureInfo.InvariantCulture) + "%"; }
        // what the bar of the whole server is made of: the details of its row, and of its ring on Home
        static CardRow Made(Health h, int what, CardRow row)
        {
            double all = what == 0 ? h.MemTotal : what == 1 ? 1 : h.DiskTotal, mine = !h.HasAiUse ? double.NaN : what == 0 ? h.AiMemory : what == 1 ? h.CpuShare(h.AiCpuMs) : h.AiDisk, used = what == 0 ? h.MemTotal - h.MemAvailable : what == 1 ? Math.Min(1, row.Fill) : h.DiskTotal - h.DiskFree; if (what == 1 && mine > used) used = mine;
            Func<double, string> say = v => double.IsNaN(v) ? "" : what == 1 ? Pct(v) : Words.Size(Math.Max(0, v)); Func<double, string> of = v => double.IsNaN(v) ? "" : what == 1 ? Pct(v) + " of the processor" : say(v) + ", " + Pct(v / all) + " of the server"; if (!(all > 0) || double.IsNaN(used)) return row;
            row.Own = mine / all; if (row.Color == Ui.Green) row.Color = ServerUse.Rest; var rest = double.IsNaN(mine) ? used : Math.Max(0, used - mine);
            if (double.IsNaN(mine)) row.Share("Used", of(used), used / all, row.Color).Fact("Ask My Model's part", "This server doesn't report it yet: install update 2.2.30 or newer.");
            else row.Share("Ask My Model", of(mine), mine / all, Look.Gold).Share("Other: " + (h.IsWindows ? "Windows" : "Linux") + " and other processes", of(rest), rest / all, row.Color);
            row.Share("Available", of(all - used), 1 - used / all, OfFree);
            if (!(mine > 0)) return row; var made = new List<Tuple<string, double>>(); Action<string, double> part = (n, v) => { if (v > 0) made.Add(Tuple.Create(n, v)); }; Action parts = () => { if (made.Count == 0) return; row.Fact("Ask My Model breakdown", CardRow.Title); foreach (var m in made.OrderByDescending(x => x.Item2)) row.Share(m.Item1, say(m.Item2) + ", " + Pct(m.Item2 / mine) + " of Ask My Model", m.Item2 / mine, Look.Gold); };
            if (what == 0) { part("AI engine (including model)", h.Of("ollama").Mem); part("AI service", h.Of("ask-my-model").Mem); part("Internet link", Link3(h, u => u.Mem)); parts(); row.Fact("Ask My Model peak since last start", Words.Size(h.AiPeak)); }
            else if (what == 1) { part("AI engine", h.CpuShare(h.Of("ollama").CpuMs)); part("AI service", h.CpuShare(h.Of("ask-my-model").CpuMs)); part("Internet link", h.CpuShare(Link3(h, u => u.CpuMs))); parts(); row.Fact("When", "Current value. Usage rises for a few seconds while the AI processes a question."); }
            else { double v; Func<string, double> f = n => h.AppDisk.TryGetValue(n, out v) ? v : 0; part("AI models", h.ModelsDisk); part("Backups", f("backups")); part("Program, settings and report knowledge", f("releases") + f("state") + f("models")); part("Logs and usage history", f("logs")); parts(); }
            return row;
        }
        static readonly Color OfFree = Color.FromArgb(176, 188, 206);
        static double Link3(Health h, Func<Health.Use, double> of) { var v = new[] { "ask-my-model-quicktunnel", "ask-my-model-namedtunnel", "cloudflared" }.Select(n => of(h.Of(n))).Where(x => !double.IsNaN(x)).ToList(); return v.Count == 0 ? double.NaN : v.Sum(); }
        void UseNow(Health h)
        {
            var rows = healthCard.Parts().SelectMany(g => g.rows).Where(r => r.Kind == RowKind.Bar).ToList(); double fill; h.Processor(out fill); double cpuMine = h.CpuShare(h.AiCpuMs), cpuAll = double.IsNaN(fill) ? double.NaN : Math.Min(1, Math.Max(fill, double.IsNaN(cpuMine) ? 0 : cpuMine));
            Func<double, double, double, Level> lv = (f, warn, high) => double.IsNaN(f) || f < warn ? Level.Ok : f >= high ? Level.Problem : Level.Notice; double mem = h.MemTotal > 0 ? 1 - h.MemAvailable / h.MemTotal : double.NaN, disk = h.DiskTotal > 0 ? 1 - h.DiskFree / h.DiskTotal : double.NaN;
            Func<string, double, double, double, double, Level, ServerUse.Ring> ring = (n, a, total, used, mine, l) => { var row = rows.FirstOrDefault(r => r.Left.StartsWith(n == "Disk" ? "Data disk" : n, StringComparison.Ordinal)); Func<double, string> say = v => total == 1 ? Pct(v) : System.Text.RegularExpressions.Regex.Replace(Words.Size(Math.Max(0, v)), @"^(\d{3,})\.\d+", "$1"); return new ServerUse.Ring { Label = n, All = a, Mine = mine / total, Level = l, Used = double.IsNaN(a) ? "" : say(used), Own = double.IsNaN(mine) || double.IsNaN(a) ? "" : say(mine), Rest = double.IsNaN(mine) || double.IsNaN(a) ? "" : say(used - mine), Free = double.IsNaN(a) ? "" : say(total - used), Act = row == null || row.Facts.Count == 0 ? (Action)null : () => Open(RowsView.Key(healthCard, row), "", row) }; };
            use.Set(new[] { ring("Memory", mem, h.MemTotal, h.MemTotal - h.MemAvailable, h.HasAiUse ? h.AiMemory : double.NaN, lv(mem, 0.8, 0.9)), ring("Processor", cpuAll, 1, cpuAll, h.HasAiUse ? cpuMine : double.NaN, lv(fill, 0.6, 1.0)), ring("Disk", disk, h.DiskTotal, h.DiskTotal - h.DiskFree, h.HasAiUse ? h.AiDisk : double.NaN, lv(disk, 0.85, 0.95)) },
                notReached != null ? "As last checked" : h.UptimeSeconds > 0 ? "Running for " + Words.Duration(h.UptimeSeconds) : "", notReached != null);
        }

        // ---------------------------------------------------------------- (1.7.0) notifications: what is said where
        // a window: something must be read or decided (a password, an action that failed, a long one that ended). A message at the bottom right: what
        // runs, what is done, and a new red problem that Live finds while another page is open. The bell: everything that waits, by server, until it
        // is solved. What is new and what is not: Attention
        readonly Attention attention = new Attention(); List<Warning> news = new List<Warning>(); bool saidOff;
        void BellCount()
        {
            news = attention.Look(selected, warns, DateTime.UtcNow); if (bell.Open) { BellSays(); return; }
            var fresh = attention.Fresh(selected, warns); bell.Count(fresh.Count, fresh.Any(w => w.Level == Level.Problem) ? Ui.Red : Ui.Of(Level.Notice));
        }
        // (after an answer of Live; Home says it itself)
        void TellNews()
        {
            if (news.Count == 0 || tabs.SelectedIndex == PageHome || bell.Open) return; saidOff = notReached != null;
            toasts.Problem(news.Count == 1 ? (news[0].Text.StartsWith(selected, StringComparison.Ordinal) ? "" : selected + ": ") + Wording.Plain(news[0].Text) : news.Count + " new problems on " + selected, "See it", () => { if (!bell.Open) bell.Toggle(); });
        }
        static Bell.One Says(Warning w, string label, Action act) { return new Bell.One { Icon = w.Level == Level.Problem ? Ico.Error : Ico.Warn, Color = Ui.Of(w.Level), Text = Wording.Plain(w.Text), Do = label, Act = act }; }
        void BellSays()
        {
            attention.Saw(selected, warns); bell.Count(0, Ui.Red); const int most = 4; var p = Current(); var parts = new List<Bell.Part>();
            Func<Warning, Bell.One> one = w => { var may = notices.May(w); return Says(w, may ? w.DoLabel : "", may ? (Action)(() => DoFix(w.Do)) : () => GoPage(PageHome)); };
            var todo = warns.Where(w => !w.Pc).OrderByDescending(w => w.Level).ToList();
            parts.Add(new Bell.Part { Title = p == null ? "Alerts" : "Alerts: " + p.Name, Items = todo.Take(most).Select(one).ToList(), None = p == null ? "No servers. Add one on Home." : health == null ? "Not checked yet. Select Refresh to read it." : "No alerts. Checked " + Words.Ago(snap.CheckedUtc, DateTime.UtcNow) + ".", Rest = todo.Count > most ? "View all " + todo.Count : "", More = () => GoPage(PageHome) });
            var pc = warns.Where(w => w.Pc).ToList(); if (pc.Count > 0) parts.Add(new Bell.Part { Title = "This PC", Items = pc.Select(one).ToList() });
            // (the others as they were last checked: only how many things wait there; what they are is said on their own page)
            var others = list.Where(x => x != p).Select(x =>
            {
                var s = ServerLink.LoadSnapshot(eng.P, x.Name); var w = s == null ? null : Waiting(x, s).Where(z => !z.Pc && z.Do != "refresh").ToList(); var red = w != null && Warnings.Worst(w) == Level.Problem; var name = x.Name;
                return Tuple.Create(w == null ? 1 : red ? 3 : w.Count > 0 ? 2 : 0, new Bell.One { Icon = red ? Ico.Error : w == null ? Ico.Clock : w.Count > 0 ? Ico.Warn : Ico.Ok, Color = red ? Ui.Red : w == null ? Ui.Grey : w.Count > 0 ? Ui.Of(Level.Notice) : Ui.Green, Text = name + (w == null ? "" : w.Count == 0 ? ": no open items" : ": " + Words.Many(w.Count, "open item")), Sub = s == null ? "Not checked yet" : "Checked " + Words.Ago(s.CheckedUtc, DateTime.UtcNow), Act = () => { if (!Free()) return; pick.SelectedItem = name; GoPage(PageHome); } });
            }).OrderByDescending(x => x.Item1).Select(x => x.Item2).ToList();
            if (others.Count > 0) parts.Add(new Bell.Part { Title = "Other servers", Items = others.Take(most).ToList(), Rest = others.Count > most ? "View all servers" : "", More = () => GoPage(PageHome) });
            bool intact; if (p != null) parts.Add(new Bell.Part { Title = "Recent activity: " + p.Name + " (this PC)", None = "No recent activity.", Rest = "View activity log", More = () => GoPlace(PageActivity, 2),
                Items = ServerLink.ReadHistory(eng.P, out intact).Where(Its).Reverse().Take(most).Select(e => new Bell.One { Icon = e.Ok ? Ico.Ok : Ico.Error, Color = e.Ok ? Ui.Green : Ui.Red, Text = History.ActionName(e.Action, e.Given) + (e.Ok ? "" : ": failed"), Sub = Words.Ago(e.TimeUtc, DateTime.UtcNow) + ", " + e.WindowsUser.Split('\\').Last(), Act = () => GoPlace(PageActivity, 2) }).ToList() });
            bell.Set(parts);
        }
        List<Warning> Waiting(ServerProfile p, Snapshot s) { var h = s.Health(); return Warnings.For(h, new WarnContext { VisualUrl = Engine.LastStampUrl(eng.P.StampedDir), NewerKit = string.IsNullOrEmpty(state.KitFolder) ? null : Warnings.NewerKit(KitFiles(state.KitFolder), h.Release, h.IsWindows), ApprovalSet = state.HasApproval, ApprovalFingerprint = state.ApprovalFingerprint, CheckedUtc = s.CheckedUtc, NowUtc = DateTime.UtcNow, Viewer = p.IsViewer }); }

        // ---------------------------------------------------------------- (1.1.31) the public address: temporary or fixed
        // Both are set up on the server (kit 2.2.30); one is in use. Switching checks first and changes nothing when
        // a check fails (the server's use-fixed-address / use-temporary-address).
        void AddressWindow()
        {
            if (!Free()) return;
            var h = health;
            if (h == null) { Say("Refresh first: the window shows the address as last checked.", Level.Notice); return; }
            var canFixed = h.Mode.Length > 0;   // (a server before 2.2.30 has only the temporary address)
            // (1.6.0) one kind of address at a time: what belongs to it shows when it is chosen; the longer words are behind the signs
            using (var f = new Sheet("Web address", "Public address of " + Current().Name + ".", 600, "Before a switch, the server checks that the address reaches it. If it doesn't, nothing changes. A switch restarts the AI service, so everyone signed in must sign in again. After it, the panel offers to prepare the visual for the new address."))
            {
                var inUse = string.IsNullOrEmpty(h.PublicUrl) ? "" : h.PublicUrl.TrimEnd('/'); var copy = f.Do("Copy", null); copy.Enabled = inUse.Length > 0; var again = new Debounce(1500, () => { if (!copy.IsDisposed) copy.Text = "Copy"; });
                copy.Click += (s, a) => { try { Clipboard.SetText(inUse); copy.Text = "Copied"; again.Call(); } catch (Exception e) { Msg.Info(f, "It could not be copied", e.Message); } };
                f.Add(new Setting(inUse.Length > 0 ? inUse.Replace("https://", "") : "No address yet", inUse.Length == 0 ? "The internet link is not running." : h.IsWeb ? "Active. Your own domain (permanent)." : h.IsFixed ? "Active. Fixed address through Cloudflare (permanent)." : "Active. Temporary: changes after a restart.", copy) { Ink = h.IsPermanent || inUse.Length == 0 ? Ui.Grey : Ui.Amber });
                var canWeb = h.WebServer.Length > 0;   // (a server before 2.2.37 does not report it)
                f.Add(new Part("Address type")); var at = h.IsWeb ? 2 : h.IsFixed ? 1 : 0; var cards = new List<ChoiceCard>();
                foreach (var k in new[] { Tuple.Create("Temporary", "For evaluation. Changes after every restart."), Tuple.Create("Fixed, through Cloudflare", canFixed ? "Permanent address on a domain managed by Cloudflare." : "This server is too old for it: install an update first (2.2.30 or newer)."), Tuple.Create("Your own domain", canWeb ? "Permanent address on your own web server and certificate." : "This server is too old for it: install an update first (2.2.37 or newer).") })
                { var c = new ChoiceCard { Title = k.Item1, Detail = k.Item2, Selected = cards.Count == at, AccessibleName = k.Item1, AccessibleDescription = k.Item2 }; cards.Add(f.Add(c)); c.Height = c.Need(f.Room); }
                var gap = f.Add(new Panel { Height = S(12), BackColor = Look.Page });
                // temporary
                var newAddr = f.Do("Use it", null); newAddr.Enabled = !h.IsPermanent; var tempRow = f.Add(new Setting("Take over the link's new address", "After a restart the internet link has another address than the reports.", newAddr));
                // fixed (Cloudflare)
                var addr = new TextBox { Text = h.FixedAddress.Length > 0 ? h.FixedAddress : "https://", Enabled = canFixed }; var tok = new TextBox { UseSystemPasswordChar = true, Enabled = canFixed };
                var fixedRow = f.Add(new Field("Address", addr, null, "A name on your own domain, for example https://ai.yourcompany.com. It is made once at Cloudflare."));
                var kept = f.Add(new Field("Tunnel token", tok, !canFixed ? "" : h.FixedPending.Length > 0 ? "Saved, but not in use yet: " + h.FixedPending.Replace("https://", "") + "." : h.FixedAddress.Length > 0 ? (h.FixedTokenSet ? "A token is saved on the server. Leave this empty to keep it." : "No token is saved yet.") : "The long code from Cloudflare. It is kept on the server only.",
                    "The token is sent once, over the encrypted connection, and approved with your approval key. It is never shown again and never kept on this PC."));
                var save = f.Do("Save", null); save.Enabled = canFixed; var how = new LinkLabel { Text = "How to make it at Cloudflare", AutoSize = true, Enabled = canFixed, Font = Font }; var fixedDo = f.Line(save, how); var fixedReady = canFixed && (h.FixedPending.Length > 0 || (h.FixedTokenSet && h.FixedAddress.Length > 0 && !h.IsFixed));
                // (1.2.4, kit 2.2.37) the company's own domain on its own web server: any DNS, the company's certificate, no Cloudflare. IT sets up
                // the DNS record and the web server site; the panel gives them the exact settings, then the server checks before switching
                var web = new TextBox { Text = h.WebAddress.Length > 0 ? h.WebAddress : "https://", Enabled = canWeb };
                var webRow = f.Add(new Field("Address", web, !canWeb ? "" : h.WebServer == "none" ? "No web server is running on this server yet (" + ServerPlatform.WebServers(h) + ")." : "Web server on this server: " + (h.WebServer == "iis" ? "IIS" : char.ToUpperInvariant(h.WebServer[0]) + h.WebServer.Substring(1)) + ".", "Your IT points the name to this server (an A record at GoDaddy or any other DNS) and adds a site to the web server on it, with your certificate."));
                var webSettings = f.Do("Show...", null); webSettings.Enabled = canWeb; var webDo = f.Add(new Setting("Settings for your IT", "DNS record and site configuration.", webSettings));
                var go = f.Do("Switch to this address", null, true); f.Buttons("Switching restarts the AI service.", go, f.Close_());
                Action show = () =>
                {
                    f.Shown_(gap, true); f.Shown_(tempRow, at == 0 && !h.IsPermanent); foreach (var x in new Control[] { fixedRow, kept, fixedDo }) f.Shown_(x, at == 1 && canFixed); foreach (var x in new Control[] { webRow, webDo }) f.Shown_(x, at == 2 && canWeb);
                    go.Enabled = at == 0 ? canFixed && h.Mode != "temporary" : at == 1 ? fixedReady : canWeb; go.Text = at == 0 ? "Switch to temporary" : at == 1 ? "Switch to fixed" : "Switch to your domain"; f.Arrange(true);
                };
                foreach (var c in cards) c.Chosen += (s, a) => { at = cards.IndexOf((ChoiceCard)s); foreach (var o in cards) o.Selected = o == s; show(); };
                Action<string> done = pickd => { f.Tag = pickd; f.Close(); };
                newAddr.Click += (s, a) => done("new");
                Func<string> webUrl = () =>
                {
                    var u = web.Text.Trim().TrimEnd('/');
                    if (!ServerRules.UrlRe.IsMatch(u) || u.EndsWith(".trycloudflare.com", StringComparison.OrdinalIgnoreCase)) { Msg.Info(f, "Ask My Model", "Type the address on your own domain, for example https://ai.yourcompany.com"); return null; }
                    return u;
                };
                webSettings.Click += (s, a) => { var u = webUrl(); if (u != null) WebSettings(f, u); };
                go.Click += (s, a) => { if (at == 0) done("temporary"); else if (at == 1) done("fixed"); else { var u = webUrl(); if (u != null) done("web " + u); } };
                how.LinkClicked += (s, a) => Msg.Info(f, "Fixed address", "Once, in the Cloudflare dashboard (your domain must be on Cloudflare):" + Environment.NewLine + Environment.NewLine
                    + "1. Networking > Tunnels > Create a tunnel, name it for example ask-my-model-" + Current().Name.ToLowerInvariant().Replace(' ', '-') + "." + Environment.NewLine
                    + "2. Choose Debian, 64-bit. Do NOT run its install command: copy only the long code after \"service install\" (the token) and paste it here." + Environment.NewLine
                    + "3. Routes > Add route > Published application: your subdomain (for example ask-my-model) on your domain, Service URL http://127.0.0.1:" + Current().BridgePort.ToString(CultureInfo.InvariantCulture) + "." + Environment.NewLine
                    + "4. Do not put a Cloudflare Access login in front of it: the visual can't pass it (the Microsoft sign-in protects the AI)." + Environment.NewLine + Environment.NewLine
                    + "Then here: type the address (https://ask-my-model.your-domain), paste the token, Save, then Switch to fixed. The panel checks it reaches this server before it switches.");
                save.Click += (s, a) =>
                {
                    var u = addr.Text.Trim().TrimEnd('/'); var t = tok.Text.Trim();
                    if (!ServerRules.UrlRe.IsMatch(u) || u.EndsWith(".trycloudflare.com", StringComparison.OrdinalIgnoreCase)) { Msg.Info(f, "Ask My Model", "Type the fixed address on your own domain, for example https://ai.yourcompany.com"); return; }
                    if (t.Length < 40 || t.Any(ch => !(char.IsLetterOrDigit(ch) && ch < 128) && "+/=_-".IndexOf(ch) < 0)) { Msg.Info(f, "Ask My Model", "Paste the tunnel token from Cloudflare (the long code after \"service install\")."); return; }
                    // (security review) the SERVER accepts a fixed address only with the approval key's signature: a token
                    // of another Cloudflare account would let that account route to this server. So the key is needed here.
                    if (!state.HasApproval || state.Unreadable) { Msg.Info(f, "Ask My Model", "Set up the approval key first (Approval key...): the server accepts a fixed address only when it is approved with it."); return; }
                    var pw = Password("Approve", "Keep " + u + " as " + Current().Name + "'s fixed address, with this tunnel token? Nothing switches yet." + Environment.NewLine + Environment.NewLine + "Approval password:", false);
                    if (pw == null) return;
                    var key = OpenKey(f, pw);
                    if (key == null) { Record("set-fixed-address", u, false, "refused here: wrong approval password"); Msg.Warning(f, "Ask My Model", "Incorrect approval password. Nothing was sent."); return; }
                    var l = Link(); if (l == null) return;
                    string work = null; Tuple<int, string> r;
                    try
                    {
                        r = Wait(f, "Saving the fixed address on " + Current().Name + "...", () =>
                        {
                        work = ServerLink.NewWorkDir();
                        // what is approved: the address and the token's SHA-256 (the server checks the same text)
                        string tokenHash; using (var sha = System.Security.Cryptography.SHA256.Create()) tokenHash = string.Concat(sha.ComputeHash(Encoding.UTF8.GetBytes(t)).Select(b => b.ToString("x2", CultureInfo.InvariantCulture)));
                        var msg = Path.Combine(work, "m"); File.WriteAllText(msg, "askmymodel-fixed-address\n" + u + "\n" + tokenHash + "\n", new UTF8Encoding(false));
                        var sig = Path.Combine(work, "s"); ServerLink.SignKit(key, msg, sig);
                        // (the token, then the signature, on standard input: never on a command line; 1.4.7: nor in a file)
                        return l.ActText("set-fixed-address", new[] { u }, t + "\n" + File.ReadAllText(sig), 60000);
                        });
                    }
                    catch (Exception e) { r = Tuple.Create(-1, e.Message); }
                    finally { if (work != null) ServerLink.WipeDir(work); t = null; key = null; tok.Text = ""; }
                    var ok = r.Item1 == 0; var text = Plain(r.Item2);
                    Record("set-fixed-address", u, ok, text);
                    Msg.Said(f, ok, "Ask My Model", (ok ? "Saved on the server. It is not in use yet: now select Switch to fixed." : "It did not work.") + Environment.NewLine + Environment.NewLine + text);
                    if (ok) { h.FixedPending = u; fixedReady = true; kept.Help = "Saved, but not in use yet: " + u.Replace("https://", "") + "."; show(); }
                };
                show(); f.Open(this);
                var choice = f.Tag as string;
                if (choice == "new")
                {
                    if (!Approve("Use the temporary tunnel's current address as " + Current().Name + "'s public address? The bridge restarts: everyone signed in must sign in again.", "use-tunnel-address", "")) return;
                    Run(History.ActionName("use-tunnel-address", null), "use-tunnel-address", null, "", OfferVisual);
                }
                else if (choice == "temporary")
                {
                    if (!Approve("Switch " + Current().Name + " to a temporary address? It changes whenever the tunnel or the server restarts. The bridge restarts: everyone signed in must sign in again. The fixed address stays saved: you can switch back.", "use-temporary-address", "")) return;
                    Run(History.ActionName("use-temporary-address", null), "use-temporary-address", null, "", OfferVisual);
                }
                else if (choice == "fixed")
                {
                    if (!Approve("Switch " + Current().Name + " to its fixed address " + h.NextFixed + "? The server first checks the address reaches it; if not, nothing changes. The bridge restarts: everyone signed in must sign in again.", "use-fixed-address", h.NextFixed)) return;
                    Run(History.ActionName("use-fixed-address", null), "use-fixed-address", null, h.NextFixed, OfferVisual);
                }
                else if (choice != null && choice.StartsWith("web ", StringComparison.Ordinal))
                {
                    var u = choice.Substring(4);
                    if (!Approve("Switch " + Current().Name + " to your own domain " + u + "? The server first checks the address reaches it through your web server; if not, nothing changes. The Cloudflare tunnels stop. The bridge restarts: everyone signed in must sign in again.", "use-web-address", u)) return;
                    SwitchToWeb(u);
                }
            }
        }
        // (1.2.4) the switch to the company's own domain. When the web server ON the server serves the address correctly
        // but the server can't reach its own public address from inside (some networks), the server says LOCAL-ONLY:
        // then the owner may switch anyway, knowing the DNS record and port 443 are right.
        void SwitchToWeb(string u)
        {
            var l = Link(); if (l == null) return;
            Busy(true, "Checking " + u + " and switching " + Current().Name + "...");
            Task.Run(() => l.Act("use-web-address", new[] { u }, null, 30 * 60 * 1000)).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var ok = !t.IsFaulted && t.Result.Item1 == 0;
                var text = t.IsFaulted ? t.Exception.GetBaseException().Message : Plain(t.Result.Item2);
                Record("use-web-address", u, ok, text);
                var local = ok ? null : ServerRules.LocalOnly(text);
                if (local != null)
                {
                    Say("Switch to your own domain: the web server is right, the check through the internet did not answer.", Level.Notice);
                    if (Msg.Confirm(this, "Your own domain", local + Environment.NewLine + Environment.NewLine + "Switch anyway? Only if the DNS record for this name points to " + Current().Name + " and port 443 is open to everyone.", "Switch anyway", "Cancel", true))
                        Run(History.ActionName("use-web-address", null), "use-web-address", new[] { u, "local-check" }, u + " (checked on the server)", OfferVisual);
                    else RefreshStatus(null);
                    return;
                }
                Say(History.ActionName("use-web-address", null) + (ok ? ": done." : ": failed. " + text.Split('\n')[0]), ok ? Level.Ok : Level.Problem);
                Msg.Said(this, ok, "Your own domain", (ok ? "Done." : "It did not work.") + (text.Length > 0 ? Environment.NewLine + Environment.NewLine + text : ""));
                RefreshStatus(ok ? (Action)OfferVisual : null);
            }));
        }
        // (1.2.4) the web server site settings for IT, made by the server for this address and its own bridge port
        void WebSettings(IWin32Window owner, string u)
        {
            var kind = health != null && health.IsWindows ? "IIS" : Choose("Which web server does IT use on " + Current().Name + "?", new[] { "Apache", "Nginx" }, new[] { "The settings for Apache", "The settings for Nginx" }, "Show the settings");
            if (kind == null) return;
            var l = Link(); if (l == null) return;
            Tuple<int, string> r;
            try { r = Wait(owner, "Reading the web server settings from " + Current().Name + "...", () => l.Act("web-settings", new[] { u, kind.ToLowerInvariant() }, null, 60000)); }
            catch (Exception e) { r = Tuple.Create(-1, e.Message); }
            Record("web-settings", u + " " + kind, r.Item1 == 0, r.Item1 == 0 ? "" : Plain(r.Item2));
            if (r.Item1 != 0) { Msg.Warning(owner, "Ask My Model", "It did not work." + Environment.NewLine + Environment.NewLine + Plain(r.Item2)); return; }
            TextWindow(owner, "Web server settings for " + u, "For your IT team: put in the paths of your certificate files, add the DNS record (an A record for the name, pointing to this server) and reload the web server. Then come back and select Switch to your domain: the server checks everything before it switches.", (r.Item2 ?? "").Replace("\r", "").Replace("\n", "\r\n"), false);
        }
        // (1.7.0) a long text to read or hand on: what it is, the text, Copy
        static void TextWindow(IWin32Window owner, string title, string say, string text, bool wrap)
        {
            using (var f = new Sheet(title, say, 880))
            {
                var tall = Math.Min(S(420), Screen.PrimaryScreen.WorkingArea.Height - S(300)); var back = f.Add(new Panel { BackColor = Look.Side, Height = tall, Padding = P(12, 10, 4, 4) });
                var box = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = wrap ? ScrollBars.Vertical : ScrollBars.Both, WordWrap = wrap, Font = Look.Mono(9f), Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Look.Side, ForeColor = Ui.Ink, Text = text, AccessibleName = title }; back.Controls.Add(box);
                var copy = f.Do("Copy", null, true); copy.Click += (s, a) => { try { Clipboard.SetText(box.Text); f.Tell("Copied."); } catch (Exception e) { f.Tell("It could not be copied: " + e.Message, true); } }; f.Buttons("", copy, f.Close_()); f.Shown += (s, a) => box.Select(0, 0); f.Open(owner);
            }
        }
        // what was copied elsewhere, to paste for the person (nothing when another program holds the clipboard: they paste it themselves)
        static string Copied() { try { return Clipboard.ContainsText() ? Clipboard.GetText() : ""; } catch (Exception) { return ""; } }
        void RollBack()
        {
            if (!Free()) return;
            if (!Approve("Roll back to the previous release on " + Current().Name + "? Everyone signed in must sign in again.", "rollback", "")) return;
            Run(History.ActionName("rollback", null), "rollback", null, "");
        }
        void Backup() { Run(History.ActionName("backup", null), "backup", null, ""); }
        // (1.4.4) the newest release of the approved Node.js line (askmymodel-admin upgrade-node: checked against nodejs.org's
        // checksums, side by side, the AI service restarted on it, the one before back by itself if it doesn't answer)
        void UpgradeNode()
        {
            if (!Free()) return;
            var h = health; if (h == null || h.IsViewer) return;
            if (!Approve("Upgrade Node.js on " + Current().Name + " to the newest " + h.NodeApproved + " LTS release? It is checked against nodejs.org's checksums; the AI service restarts on it (everyone signed in signs in again) and goes back to " + (h.NodeVersion.Length > 0 ? h.NodeVersion : "the one before") + " by itself if it doesn't answer.", "upgrade-node", "")) return;
            Run(History.ActionName("upgrade-node", null), "upgrade-node", null, "");
        }
        void UpgradeEngine()
        {
            if (!Free()) return;
            if (!Approve("Install the AI engine (Ollama) version the AI models were tested with on " + Current().Name + "? Questions pause for about a minute. The models and settings are kept.", "upgrade-ollama", "")) return;
            Run(History.ActionName("upgrade-ollama", null), "upgrade-ollama", null, "");
        }
        // (1.3.1) one person signed out of the AI in the visual (not of this panel), approved like every change
        void SignOutOne()
        {
            if (!Free()) return;
            var p = signedNow.SelectedItems.Count == 1 ? signedNow.SelectedItems[0].Tag as Health.SignedInPerson : null;
            if (p == null || Current() == null) return;
            if (p.Ref.Length == 0) { Msg.Info(this, "Install update 2.2.41 first", "This server can't sign one person out yet."); return; }
            var who = p.Name + (p.Account.Length > 0 ? " (" + p.Account + ")" : "");
            if (!Approve("Sign " + who + " out of the AI on " + Current().Name + "? They must sign in again in the Power BI visual; nobody else is affected, and access to this panel is not changed.", "signout-user", p.Account)) return;
            var l = Link(); if (l == null) return;
            Busy(true, "Signing " + p.Name + " out...");
            Task.Run(() => l.AdminRequest("POST", "/api/admin/signout-user", JsonText.Write(new Dictionary<string, object> { { "ref", p.Ref } }))).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var st = t.IsFaulted ? null : MiniJson.Str(MiniJson.Parse(t.Result), "status");
                var ok = st == "signed_out";
                Record("signout-user", p.Account, ok, ok ? "signed out" : st == "not_found" ? "already signed out" : t.IsFaulted ? t.Exception.GetBaseException().Message : "not done");
                if (ok) toasts.Done(p.Name + " is signed out of the AI. They sign in again when they want to ask.");
                else if (st == "not_found") Msg.Info(this, p.Name + " was already signed out", "Their sign-in had ended (or they signed out themselves).");
                else Msg.Problem(this, "Couldn't sign " + p.Name + " out", t.IsFaulted ? t.Exception.GetBaseException().Message : "The server did not confirm it.");
                RefreshStatus(null);
            }));
        }
        void SignOutAll()
        {
            if (!Free()) return;
            if (!Approve("Sign everyone out of the AI on " + Current().Name + "? Everyone using the AI in the Power BI visual must sign in again there. Access to this panel (admins and viewers) is not changed.", "signout-all", "")) return;
            var l = Link(); if (l == null) return;
            Busy(true, "Signing everyone out...");
            Task.Run(() => l.AdminRequest("POST", "/api/admin/signout-all", "{}")).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var n = t.IsFaulted ? null : MiniJson.Str(MiniJson.Parse(t.Result), "sessions");
                var ok = n != null;
                Record("signout-all", "", ok, ok ? (n == "1" ? "1 person" : n + " people") + " signed out" : t.IsFaulted ? t.Exception.GetBaseException().Message : Plain(t.Result));
                if (ok) toasts.Done(n == "0" ? "Nobody was signed in to the AI" : n == "1" ? "1 person is signed out of the AI" : n + " people are signed out of the AI"); else Msg.Said(this, false, "Sign everyone out of the AI", "It did not work: " + (t.IsFaulted ? t.Exception.GetBaseException().Message : Plain(t.Result)));
                RefreshStatus();
            }));
        }
        // (1.2.5) the AI models window: every model on the server against the model library (approved models at their tested
        // versions, kit 2.2.38), with what may be done to each. The server checks every action again: only approved models
        // can be downloaded or switched to; the model in use and the question search model can't be removed; the model to
        // switch back to only after a second yes. Viewers see the list; only admins change anything.
        // (1.3.0) the two AI settings an admin may change, each from a fixed list; the server accepts nothing else
        void AiSettingsWindow()
        {
            if (!Free()) return;
            var p = Current(); if (p == null || health == null) { Msg.Info(this, "Select Refresh first", "The panel needs the server's current settings before changing them."); return; }
            string wasWait = AiSettings.Wait(health.AiWaitMs), wasReady = AiSettings.Ready(health.AiKeepReady), wasTogether = AiSettings.Together(health.AiTogether), wasQueue = AiSettings.Queue(health.AiQueue);
            using (var f = new Sheet("AI settings", "Response time limit and concurrency.", 620))
            {
                Func<string[], string, Func<string, string>, Drop> list = (all, now, words) => { var d = new Drop { Width = S(258), ItemHeight = S(26) }; foreach (var x in all) d.Items.Add(words(x)); d.SelectedIndex = Array.IndexOf(all, now); return d; };
                var waits = AiSettings.Choices(AiSettings.Waits, wasWait); var wait = list(waits, wasWait, AiSettings.WaitWords); var readies = AiSettings.Choices(AiSettings.Readies, wasReady); var ready = list(readies, wasReady, AiSettings.ReadyWords);
                // (1.3.0) the server's capacity: raise these after the server gets more processors (measured 17 Dec 2026 on a
                // 12-thread PC without a GPU: 2 side by side answered the most in time; 3 ran every question out of time)
                var togethers = AiSettings.Choices(AiSettings.Togethers, wasTogether); var together = list(togethers, wasTogether, AiSettings.TogetherWords); var queues = AiSettings.Choices(AiSettings.Queues, wasQueue); var queue = list(queues, wasQueue, AiSettings.QueueWords);
                f.Add(new Setting("Response time limit", "Users are asked to try again after this time.", wait, "Increase this value on slower servers. When the limit is reached, the user is asked to try again."));
                f.Add(new Setting("Keep model loaded", "Loading a model takes 10 to 30 seconds.", ready, "Always keeps the model in memory (about 3 GB)."));
                f.Add(new Setting("Concurrent questions", "Recommended without a GPU: 2.", together, "Without a GPU, higher values slow down every question. Increase this only after adding processor capacity."));
                f.Add(new Setting("Queue limit", "Additional users are asked to try again later.", queue));
                var save = f.Do("Save", null, true); save.DialogResult = DialogResult.OK; f.AcceptButton = save; f.Buttons("", save, f.Close_("Cancel"));
                Action changed = () => { save.Enabled = waits[wait.SelectedIndex] != wasWait || readies[ready.SelectedIndex] != wasReady || togethers[together.SelectedIndex] != wasTogether || queues[queue.SelectedIndex] != wasQueue; f.Tell(save.Enabled ? "Saving restarts the AI service. If it doesn't respond, the previous setting is restored." : ""); };
                foreach (var d in new[] { wait, ready, together, queue }) d.SelectedIndexChanged += (s, a) => changed(); changed();
                if (f.Open(this) != DialogResult.OK) return;
                string newWait = waits[wait.SelectedIndex], newReady = readies[ready.SelectedIndex];
                var changes = new List<string[]>();
                if (newWait != wasWait) changes.Add(new[] { "wait", newWait });
                if (newReady != wasReady) changes.Add(new[] { "ready", newReady });
                string newTogether = togethers[together.SelectedIndex], newQueue = queues[queue.SelectedIndex];
                if (newTogether != wasTogether) changes.Add(new[] { "together", newTogether });
                if (newQueue != wasQueue) changes.Add(new[] { "queue", newQueue });
                if (changes.Count == 0) { Msg.Info(this, "Nothing changed", "The AI settings are the same as before."); return; }
                var what = string.Join(" and ", changes.Select(c => c[0] == "wait" ? "the longest thinking time to " + AiSettings.WaitWords(c[1]) : c[0] == "ready" ? "keep the model ready: " + AiSettings.ReadyWords(c[1]).ToLowerInvariant()
                    : c[0] == "together" ? "questions side by side to " + AiSettings.TogetherWords(c[1]) : "AI questions taken at once to " + AiSettings.QueueWords(c[1])));
                if (!Approve("Change " + what + " on " + p.Name + "? The AI service restarts. " + Again(), "ai-settings", string.Join(" ", changes.Select(c => c[0] + " " + c[1])))) return;
                // one change after another (each restarts what it needs; one that doesn't work stops the rest)
                Action next = null;
                for (var i = changes.Count - 1; i >= 0; i--) { var c = changes[i]; var after = next; next = () => Run(History.ActionName("ai-settings", null), "ai-settings", c, c[0] + " " + c[1], null, after); }
                next();
            }
        }

        // ------------------------------------------------------------------------------------------------ report knowledge
        // (1.3.0) "Update report knowledge": an admin signs in on THIS PC only when they press it (Microsoft's device
        // sign-in, in their browser), the models' INFO.VIEW lists are read as them (names, formulas, relationships; never
        // data) and sent to the server (receive-definition). The sign-in stays in memory and is forgotten at the end.
        void UpdateKnowledge()
        {
            if (!Free()) return;
            var p = Current(); if (p == null) return;
            if (health == null) { Msg.Info(this, "Select Refresh first", "The panel needs the server's current state first."); return; }
            if (health.ClientId.Length == 0 || health.TenantId.Length == 0) { Msg.Warning(this, "Not on this server yet", "Install the server update first: it tells the panel which Microsoft sign-in to use."); return; }
            var need = health.Reports.Where(k => k.Level != Level.Ok).Select(k => k.Report).ToList();
            var intro = need.Count > 0 ? "These reports need it: " + string.Join(", ", need) + "." : "All reports are up to date. Update a report after its model changes.";
            if (!Msg.Confirm(this, "Update report knowledge", intro + Environment.NewLine + Environment.NewLine
                + "You sign in once in your browser, as an Admin, Member or Contributor of the workspace. Names and formulas are read, never data. The sign-in is forgotten afterwards.", "Sign in", "Cancel", false, MsgKind.Info)) return;
            PowerBiAdmin pbi;
            try { pbi = new PowerBiAdmin(health.TenantId, health.ClientId); } catch (Exception e) { Msg.Problem(this, "Can't start the sign-in", e.Message); return; }
            if (!SignIn(pbi)) { pbi.Dispose(); return; }
            Busy(true, "Reading your Power BI models...");
            Task.Run(() => pbi.Models()).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                if (t.IsFaulted) { pbi.Dispose(); Msg.Problem(this, "Couldn't read your Power BI models", t.Exception.GetBaseException().Message); return; }
                var chosen = PickModels(t.Result, need.Count > 0 ? need : health.Reports.Select(k => k.Report).ToList());
                if (chosen == null || chosen.Count == 0) { pbi.Dispose(); return; }
                if (!Approve("Update the AI's knowledge of " + Words.Many(chosen.Count, "model") + " on " + p.Name + "? (" + string.Join(", ", chosen.Select(m => m.Name)) + ")", "receive-definition", string.Join(", ", chosen.Select(m => m.Name)))) { pbi.Dispose(); return; }
                var l = Link(); if (l == null) { pbi.Dispose(); return; }
                Busy(true, "Updating report knowledge on " + p.Name + "...");
                Task.Run(() =>
                {
                    var lines = new List<string>(); var allOk = true;
                    try
                    {
                        foreach (var m in chosen)
                        {
                            string tmp = null;
                            try
                            {
                                int measures, withFormula;
                                var json = KnowledgePayload.Build(m, pbi.Lists(m), out measures, out withFormula);
                                // (1.3.1) Power BI's query endpoint gives the formulas empty even to a workspace Admin: then the
                                // model's own definition is exported (Fabric), its Power Query taken out on this PC
                                if (measures > 0 && withFormula < measures / 2) json = KnowledgePayload.BuildTmdl(m, pbi.ExportTmdl(m));
                                tmp = Path.GetTempFileName();
                                File.WriteAllText(tmp, json, new UTF8Encoding(false));
                                var r = l.Act("receive-definition", new string[0], tmp, 5 * 60 * 1000);
                                var said = Plain(r.Item2);
                                if (r.Item1 == 0) lines.Add(m.Name + ": updated (" + System.Text.RegularExpressions.Regex.Replace(said.Split('\n')[0], "^ok [^:]*:\\s*", "") + "). Its search is made again at its next question.");
                                else { allOk = false; lines.Add(m.Name + ": not updated. " + said.Split('\n')[0]); }
                            }
                            catch (Exception e) { allOk = false; lines.Add(m.Name + ": not updated. " + Masker.Mask(e.GetBaseException().Message)); }
                            finally { if (tmp != null) try { File.Delete(tmp); } catch { } }
                        }
                    }
                    finally { pbi.Dispose(); }
                    return Tuple.Create(allOk, lines);
                }).ContinueWith(t2 => UI(() =>
                {
                    Busy(false, null);
                    var ok = !t2.IsFaulted && t2.Result.Item1;
                    var text = t2.IsFaulted ? t2.Exception.GetBaseException().Message : string.Join(Environment.NewLine, t2.Result.Item2);
                    Record("receive-definition", string.Join(", ", chosen.Select(m => m.Name)), ok, text);
                    Msg.Said(this, ok, "Update report knowledge", text);
                    RefreshStatus(null);
                }));
            }));
        }
        // Microsoft's device sign-in: a code shown here, typed in the browser; looked for every few seconds
        bool SignIn(PowerBiAdmin pbi)
        {
            PowerBiAdmin.DeviceCode d;
            try { d = Wait(this, "Asking Microsoft for a sign-in code...", () => pbi.Start()); } catch (Exception e) { Msg.Problem(this, "Can't start the sign-in", e.Message); return false; }
            using (var f = new Form { Text = "Ask My Model - sign in to Power BI", ClientSize = new Size(520, 270), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, Font = Font, BackColor = Color.White, ShowInTaskbar = false })
            {
                var t1 = new Label { Text = "Sign in with your Power BI account", Font = Look.F(12f, true), AutoSize = true, Location = new Point(18, 16) };
                var t2 = new Label { Text = "1. Select Open sign-in page (the code is copied for you).  2. Paste the code there and sign in.", ForeColor = Ui.Grey, Bounds = new Rectangle(18, 50, 490, 36) };
                var code = new TextBox { Text = d.UserCode, ReadOnly = true, Font = Look.Mono(20f), Bounds = new Rectangle(18, 92, 260, 42), TextAlign = HorizontalAlignment.Center, BorderStyle = BorderStyle.FixedSingle, BackColor = Color.White };
                var open = new Button { Text = "Open sign-in page", Bounds = new Rectangle(292, 96, 210, 34), FlatStyle = FlatStyle.Flat, BackColor = Ui.Ink, ForeColor = Color.White };
                var state = new Label { Text = "Waiting for you to sign in...", ForeColor = Ui.Grey, Bounds = new Rectangle(18, 150, 490, 44) };
                var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(412, 222, 90, 30), FlatStyle = FlatStyle.Flat };
                open.Click += (s, a) => { try { Clipboard.SetText(d.UserCode); } catch { } try { System.Diagnostics.Process.Start(d.Url); } catch { state.Text = "Open " + d.Url + " in your browser."; } };
                f.Controls.AddRange(new Control[] { t1, t2, code, open, state, cancel });
                f.CancelButton = cancel;
                var stop = false; var signedIn = false;
                f.FormClosed += (s, a) => stop = true;
                f.Shown += (s, a) => Task.Run(() =>
                {
                    var until = DateTime.UtcNow.AddSeconds(Math.Min(900, d.ExpiresIn));
                    while (!stop && DateTime.UtcNow < until)
                    {
                        System.Threading.Thread.Sleep(Math.Max(3, d.Interval) * 1000);
                        if (stop) return;
                        try { if (pbi.Poll(d)) { signedIn = true; f.BeginInvoke((Action)(() => { f.DialogResult = DialogResult.OK; f.Close(); })); return; } }
                        catch (Exception e) { var m = e.Message; if (!f.IsDisposed) f.BeginInvoke((Action)(() => state.Text = m)); return; }
                    }
                    if (!stop && !f.IsDisposed) f.BeginInvoke((Action)(() => state.Text = "The sign-in code expired. Close this and start again."));
                });
                return Ui.Fit(f).ShowDialog(this) == DialogResult.OK && signedIn;
            }
        }
        // the models to update: those named like a report that needs it are ticked
        List<PbiModel> PickModels(List<PbiModel> models, List<string> wanted)
        {
            if (models.Count == 0) { Msg.Info(this, "No models found", "Your Power BI account sees no semantic models. Sign in with an account that has access to the report workspaces."); return null; }
            var want = new HashSet<string>(wanted.Select(KnowledgePayload.Norm));
            var sorted = models.OrderByDescending(m => want.Contains(KnowledgePayload.Norm(m.Name))).ThenBy(m => m.Workspace).ThenBy(m => m.Name).ToList();
            using (var f = new Form { Text = "Ask My Model - choose the models", ClientSize = new Size(620, 460), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false, Font = Font, BackColor = Color.White, ShowInTaskbar = false })
            {
                var t1 = new Label { Text = "Select the models to update", Font = Look.F(12f, true), AutoSize = true, Location = new Point(18, 16) };
                var t2 = new Label { Text = "Ticked: the models named like a report that needs it. Only names, formulas and relationships are read.", ForeColor = Ui.Grey, Bounds = new Rectangle(18, 48, 590, 20) };
                var list = new CheckedListBox { Bounds = new Rectangle(18, 76, 584, 320), CheckOnClick = true, BorderStyle = BorderStyle.FixedSingle };
                foreach (var m in sorted) list.Items.Add(m, want.Contains(KnowledgePayload.Norm(m.Name)));
                var go = new Button { Text = "Update ticked", DialogResult = DialogResult.OK, Bounds = new Rectangle(390, 412, 120, 32), FlatStyle = FlatStyle.Flat, BackColor = Ui.Ink, ForeColor = Color.White };
                var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(518, 412, 84, 32), FlatStyle = FlatStyle.Flat };
                f.Controls.AddRange(new Control[] { t1, t2, list, go, cancel });
                f.AcceptButton = go; f.CancelButton = cancel;
                if (Ui.Fit(f).ShowDialog(this) != DialogResult.OK) return null;
                return list.CheckedItems.Cast<PbiModel>().Take(20).ToList();
            }
        }

        void Model()
        {
            if (!Free()) return;
            var p = Current(); if (p == null) return;
            var l = Link(); if (l == null) return;
            var admin = !p.IsViewer;
            using (var f = new Form { Text = "Ask My Model - " + p.Name + " - AI models", ClientSize = new Size(900, 540), StartPosition = FormStartPosition.CenterParent, MinimizeBox = false, MaximizeBox = false, FormBorderStyle = FormBorderStyle.FixedDialog, Font = Font })
            {
                var models = new AiModels(); var info = new Label { Bounds = new Rectangle(16, 12, 868, 24), ForeColor = Ui.Grey, Text = "Only validated models are available. Select a model to view its actions.", Tag = new More("Models are validated at a specific version. The server rejects other versions and never removes the active model or the search model.") };
                var lv = Rich(new[] { "Model", "Size", "Status", "Approval", "Used for", "Test result" }, i => { var m = (AiModel)i.Tag; var on = m.Name == models.ChatModel; return new Look.Entry { Icon = m.Role == "embed" ? Ico.Search : Ico.Robot, Strong = on, Title = m.Name, Sub = string.Join("   ·   ", new[] { m.SizeBytes > 0 ? Words.Size(m.SizeBytes) : "", m.ApprovalText, m.Tested }.Where(x => !string.IsNullOrEmpty(x))), Right = m.StatusText, Light = m.Installed && !m.Approved ? Level.Problem : on || m.Role == "embed" && m.Installed ? Level.Ok : (Level?)null }; });
                lv.Dock = DockStyle.None; lv.Bounds = new Rectangle(16, 60, 868, 320);
                var download = new Button { Text = "Download", Bounds = new Rectangle(16, 392, 110, 30) };
                var use = new Button { Text = "Switch to it", Bounds = new Rectangle(134, 392, 110, 30) };
                var back = new Button { Text = "Switch back", Bounds = new Rectangle(252, 392, 120, 30) };
                var remove = new Button { Text = "Remove", Bounds = new Rectangle(380, 392, 100, 30) }; Ui.Usable(f, download, use, back, remove);
                var refresh = new Button { Text = "Refresh", Bounds = new Rectangle(794, 392, 90, 30) };
                var status = new Label { Bounds = new Rectangle(16, 432, 868, 60), ForeColor = Ui.Grey };
                var close = new Button { Text = "Close", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(804, 498, 80, 30) };
                Func<AiModel> picked = () => lv.SelectedItems.Count == 1 ? lv.SelectedItems[0].Tag as AiModel : null;
                // (1.2.6, review) one thing at a time: while the list is read or an action runs, every button waits, and the
                // window can't be closed (its result would be lost); server calls never run on the window's own thread
                var busy = false;
                Action enable = () =>
                {
                    var m = picked();
                    var on = admin && !busy && models.Ollama != "not answering" && models.Library != "missing";
                    download.Enabled = on && m != null && m.CanDownload;
                    use.Enabled = on && m != null && m.CanSwitchTo;
                    remove.Enabled = admin && !busy && models.Ollama != "not answering" && m != null && m.CanRemove;
                    var prev = models.Previous;
                    back.Enabled = on && prev != null && prev.CanSwitchTo;
                    refresh.Enabled = !busy;
                };
                Action<string> start = text => { busy = true; enable(); status.Text = text; status.ForeColor = Ui.Grey; f.UseWaitCursor = true; };
                Action stop = () => { busy = false; f.UseWaitCursor = false; };
                Action load = null;
                load = () =>
                {
                    start("Reading the AI models on " + p.Name + "...");
                    Task.Run(() => { try { return l.Act("models", null, null, 30000); } catch (Exception e) { return Tuple.Create(-1, e.Message); } }).ContinueWith(t => f.BeginInvoke((Action)(() =>
                    {
                        stop();
                        var r = t.Result;
                        lv.Items.Clear();
                        if (r.Item1 != 0)
                        {
                            models = new AiModels();
                            status.Text = "The list could not be read: " + Plain(r.Item2).Split('\n')[0] + (Plain(r.Item2).Contains("not an action") ? " (install server update 2.2.38 or newer first)" : "");
                            status.ForeColor = Ui.Red; enable(); return;
                        }
                        models = AiModels.Parse(r.Item2);
                        foreach (var m in models.Items)
                        {
                            var it = new ListViewItem(m.Name) { Tag = m, UseItemStyleForSubItems = false };
                            it.SubItems.Add(m.SizeBytes > 0 ? Words.Size(m.SizeBytes) : "-"); it.SubItems.Add(m.StatusText);
                            var ap = it.SubItems.Add(m.ApprovalText); if (m.Installed && !m.Approved) ap.ForeColor = Ui.Red;
                            it.SubItems.Add(m.Role == "chat" ? "Answers" : m.Role == "embed" ? "Search" : "-"); it.SubItems.Add(m.Tested);
                            lv.Items.Add(it);
                        }
                        var engine = health != null && !string.IsNullOrEmpty(health.EngineVersion) ? health.EngineVersion : "?";
                        var problem = models.Library == "missing" ? "This server's model library is missing: install the server update again (Install update...). Nothing can be switched or downloaded until then." + Environment.NewLine
                            : models.Ollama == "not answering" ? "The AI engine (Ollama) is not answering: restart it (Restart... > AI engine), then Refresh." + Environment.NewLine : "";
                        status.Text = problem + "In use: " + (models.ChatModel.Length > 0 ? models.ChatModel : "-") + (models.Previous != null ? "   ·   before it: " + models.Previous.Name : "") + "   ·   AI engine " + engine + (models.EngineTested.Length > 0 && engine != "?" && engine != models.EngineTested ? ", tested with " + models.EngineTested + " (Upgrade AI engine installs it)" : "");
                        status.ForeColor = problem.Length > 0 ? Ui.Red : Ui.Grey;
                        enable();
                    })));
                };
                // one server action from this window, in the background; the list is read again after it
                Action<string, string, string[], string> act = null;   // (it calls itself once: a removal asked again)
                act = (title, action, args, given) =>
                {
                    start(title + "...");
                    Task.Run(() => { try { return l.Act(action, args, null, 15 * 60 * 1000); } catch (Exception e) { return Tuple.Create(-1, e.Message); } }).ContinueWith(t => f.BeginInvoke((Action)(() =>
                    {
                        stop();
                        var ok = t.Result.Item1 == 0; var text = Plain(t.Result.Item2);
                        Record(action, given, ok, text);
                        // (the server says when the model to remove is the switch-back one: asked again, then sent with previous-ok)
                        if (!ok && action == "remove-model" && text.Contains("PREVIOUS:"))
                        {
                            if (Msg.Confirm(f, "Ask My Model", given + " is the model to switch back to. Remove it anyway? Then there is no model to switch back to.", "Remove it", "Keep it", true))
                            { act(title, action, new[] { given, "previous-ok" }, given); return; }
                            load(); return;
                        }
                        Msg.Said(f, ok, title, (ok ? "Done." : "It did not work.") + (text.Length > 0 ? Environment.NewLine + Environment.NewLine + text : ""));
                        load();
                    })));
                };
                lv.SelectedIndexChanged += (s2, a2) => enable();
                refresh.Click += (s2, a2) => { if (!busy) load(); };
                f.FormClosing += (s2, a2) =>
                {
                    if (!busy) return;
                    a2.Cancel = true;
                    Msg.Info(f, "Ask My Model", "Please wait: " + status.Text.Split('\n')[0] + " It finishes on the server even if this window closes, and its result is shown here.");
                };
                use.Click += (s2, a2) =>
                {
                    var m = picked(); if (busy || m == null || !m.CanSwitchTo) return;
                    if (!Approve("Switch the AI on " + p.Name + " to " + m.Name + "? It was tested: " + (m.Tested.Length > 0 ? m.Tested : "approved") + ". The AI service restarts. " + Again() + " If the model doesn't answer on this server, the model before comes back by itself.", "set-model", m.Name)) return;
                    act("Switch the AI model", "set-model", new[] { m.Name }, m.Name);
                };
                back.Click += (s2, a2) =>
                {
                    var m = models.Previous; if (busy || m == null) return;
                    if (!Approve("Switch the AI on " + p.Name + " back to " + m.Name + "? The AI service restarts. " + Again(), "set-model", m.Name)) return;
                    act("Switch the AI model back", "set-model", new[] { m.Name }, m.Name);
                };
                remove.Click += (s2, a2) =>
                {
                    var m = picked(); if (busy || m == null || !m.CanRemove) return;
                    if (!Approve("Remove " + m.Name + " from " + p.Name + "? It frees " + Words.Size(m.SizeBytes) + "." + (m.Approved ? " It is approved: it can be downloaded again later." : ""), "remove-model", m.Name)) return;
                    act("Remove an AI model", "remove-model", new[] { m.Name }, m.Name);
                };
                download.Click += (s2, a2) =>
                {
                    var m = picked(); if (busy || m == null || !m.CanDownload) return;
                    if (!Approve("Download " + m.Name + " (" + Words.Size(m.SizeBytes) + ") to " + p.Name + "? It downloads in the background; questions keep working.", "model-download", m.Name)) return;
                    start("Asking " + p.Name + " to download " + m.Name + "...");
                    Task.Run(() =>
                    {
                        try { var body = l.AdminRequest("POST", "/api/admin/model/pull", "{\"model\":" + Quote(m.Name) + "}"); return Tuple.Create(MiniJson.Str(MiniJson.Parse(body), "ok") == "true", MiniJson.Str(MiniJson.Parse(body), "error") ?? ""); }
                        catch (Exception e) { return Tuple.Create(false, e.Message); }
                    }).ContinueWith(t => f.BeginInvoke((Action)(() =>
                    {
                        stop();
                        var r = t.Result;
                        Record("model-download", m.Name, r.Item1, r.Item2);
                        Msg.Said(f, r.Item1, "AI models", r.Item1 ? "The download started on the server. Its progress shows under Services after Refresh; when it is finished, the model shows here as approved." : "It did not start: " + r.Item2);
                        load();
                    })));
                };
                f.Controls.AddRange(new Control[] { info, lv, download, use, back, remove, refresh, status, close });
                f.CancelButton = close;
                f.Shown += (s2, a2) => load();
                Ui.Fit(f).ShowDialog(this);
            }
            RefreshStatus();
        }
        // (1.4.1) where Home's links and fix buttons lead
        void GoPage(int page) { tabs.SelectedIndex = page; }
        void GoLogs(int source) { tabs.SelectedIndex = PageActivity; actTabs.SelectedIndex = 1; logSource.SelectedIndex = source; if (logRows.Count == 0) LoadLogs(); }
        void CopyAddress(string url)
        {
            if (string.IsNullOrEmpty(url)) return;
            try { Clipboard.SetText(url.TrimEnd('/')); Say("Copied " + url.TrimEnd('/') + ".", Level.Ok); } catch (Exception e) { Say("It could not be copied: " + e.Message, Level.Problem); }
        }
        // a notice's fix (Warning.Do: a fixed name; anything else does nothing)
        void DoFix(string name)
        {
            if (!Free()) return;
            switch (name ?? "")
            {
                case "restart:bridge": RestartPart("bridge"); break;
                case "restart:ollama": RestartPart("ollama"); break;
                case "restart:tunnel": RestartPart("tunnel"); break;
                case "models": Model(); break;
                case "address": AddressWindow(); break;
                case "prepare-visual": PrepareVisual(); break;
                case "visual-address": VisualAddress(); break;
                case "knowledge": UpdateKnowledge(); break;
                case "approval": ApprovalKeyWindow(); break;
                case "install-update": InstallUpdate(); break;
                case "refresh": RefreshStatus(); break;
                case "cloud-ai": AiEngineWindow(); break;
                case "backup": Backup(); break;
            }
        }

        // (1.4.0) the visual button: Prepare visual (stamped) or Visual address (the address typed in the visual's Format
        // pane), as the server's visual type says
        void VisualMain() { if (health != null && health.AddressVisual) VisualAddress(); else PrepareVisual(); }

        // the server's public address for the Ask My Model visual (typed in its Format > Connection > Server address),
        // only when it is the address the server really gives (as Prepare visual checks), with Copy and the visual's file
        void VisualAddress()
        {
            var h = health; if (h == null) { Say("Refresh first.", Level.Notice); return; }
            var url = (h.PublicUrl ?? "").TrimEnd('/');
            var real = h.Mode == "fixed" ? h.FixedAddress : h.Mode == "temporary" ? (h.TunnelUrl ?? "").TrimEnd('/') : h.Mode == "web" ? h.WebAddress : h.Mode.Length == 0 ? url : "";
            if (url.Length == 0 || !ServerRules.UrlRe.IsMatch(url)) { Msg.Info(this, "Visual address", "The server has no public address yet (Address... first)."); return; }
            if (real != url) { Msg.Warning(this, "Visual address", "The server's public address (" + url + ") is not the address it really gives (" + (real.Length > 0 ? real : "none") + "). Address... first, and check who changed it (Activity > Change history)."); return; }
            var file = Directory.Exists(eng.P.AddressDir) ? Directory.GetFiles(eng.P.AddressDir, "*.pbiviz").OrderByDescending(x => x).FirstOrDefault() : null;
            using (var f = new Form { Font = Font, Text = "Ask My Model - Visual address", ClientSize = new Size(600, 250), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, ShowInTaskbar = false, BackColor = Color.White })
            {
                var lb = new Label { UseMnemonic = false, Text = "Enter this address in each report under Format > Connection > Server address, and then publish.", Bounds = new Rectangle(14, 12, 572, 40) };
                var box = new TextBox { Text = url, ReadOnly = true, Font = Look.Mono(11f), Bounds = new Rectangle(14, 58, 460, 28) };
                var copy = new Button { Text = "Copy", Bounds = new Rectangle(482, 57, 104, 30) };
                copy.Click += (s, a) => { try { Clipboard.SetText(url); copy.Text = "Copied"; } catch (Exception e) { Msg.Info(f, "Ask My Model", e.Message); } };
                var note = new Label { ForeColor = Ui.Grey, Bounds = new Rectangle(14, 98, 572, 60),
                    Text = h.IsPermanent ? "Permanent address." : "Temporary: after a restart of the internet link, type the new one again.",
                    Tag = new More("The visual needs the report's own link too (Format > Connection > Report link). Not in the report yet? Save the visual file, then import it in Power BI Desktop: Build (before: Visualizations) > ... > Import a visual from a file.") };
                var save = new Button { Text = "Save the visual file...", Bounds = new Rectangle(14, 200, 200, 32), Enabled = file != null };
                save.Click += (s, a) =>
                {
                    using (var d = new SaveFileDialog { FileName = Path.GetFileName(file), Filter = "Power BI visual (*.pbiviz)|*.pbiviz" })
                        if (d.ShowDialog(f) == DialogResult.OK) { try { File.Copy(file, d.FileName, true); Say("Saved " + Path.GetFileName(d.FileName) + ".", Level.Ok); } catch (Exception e) { Msg.Info(f, "Ask My Model", e.Message); } }
                };
                var close = new Button { Text = "Close", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(486, 200, 100, 32) };
                f.Controls.AddRange(new Control[] { lb, box, copy, note, save, close }); f.CancelButton = close; Ui.Usable(f, save);
                Record("visual-address", url, true, "");
                Ui.Fit(f).ShowDialog(this);
            }
        }

        // (1.4.3, kit 2.2.45) which AI plans the questions: the local AI (the default) or a cloud AI by API key. The key is
        // typed here, sent once over the encrypted connection on standard input, and forgotten: never saved on this PC,
        // never shown again, never in the history (only "set"). The server switches to the cloud only after a test call
        // works; a cloud call that fails later is planned by the local AI.
        void AiEngineWindow()
        {
            // (review) row links work while an action runs: never two AI changes at once
            if (!Free()) return;
            var h = health; if (h == null) { Say("Refresh first.", Level.Notice); return; }
            if (h.AiProfiles >= 0) { CloudAisWindow(); return; }   // (1.4.6) a server with the table of saved cloud AIs
            if (h.IsViewer) { Msg.Info(this, "AI that plans the questions", "Only an admin can change this. In use now: " + CloudAi.InUse(h) + "."); return; }
            if (h.AiEngine.Length == 0) { Msg.Info(this, "AI that plans the questions", Current().Name + " runs a release before 2.2.45, which has no cloud AI: install the server update first (Install update...)."); return; }
            bool cloud; string prov, model, addr, key = null; bool removeKey = false, testOnly = false, unsaved = false;
            using (var f = new Form { Font = Font, Text = "Ask My Model - AI that plans the questions", ClientSize = new Size(660, 560), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, ShowInTaskbar = false, BackColor = Color.White })
            {
                var q = new Label { Text = "Which AI plans the questions on " + Current().Name + "?", Font = Look.F(10.5f, true), Bounds = new Rectangle(18, 14, 624, 24), UseMnemonic = false };
                var sub = new Label { Text = "The AI interprets the question. Answers always come from the report.", ForeColor = Ui.Grey, Bounds = new Rectangle(18, 40, 624, 32), UseMnemonic = false };
                var local = new ChoiceCard { Title = "Local AI (on this server)", Detail = "All data stays on the server. Slower without a GPU, with limited concurrency.", Bounds = new Rectangle(18, 76, 624, 84), Selected = !h.UsesCloudAi };
                var cl = new ChoiceCard { Title = "Cloud AI by API key (faster)", Detail = "The question's words and the report's field names go to the provider you choose; never data, numbers or sign-ins. If it fails, the local AI answers.", Bounds = new Rectangle(18, 168, 624, 84), Selected = h.UsesCloudAi };
                var pl = new Label { Text = "Cloud AI", Bounds = new Rectangle(18, 270, 140, 22) };
                var pc = new Drop { DropDownStyle = ComboBoxStyle.DropDownList, Bounds = new Rectangle(170, 266, 260, 24) };
                foreach (var x in CloudAi.All) pc.Items.Add(x.Label);
                pc.SelectedIndex = Math.Max(0, Array.FindIndex(CloudAi.All, x => x.Id == (h.AiProvider.Length > 0 ? h.AiProvider : "groq")));
                var ml = new Label { Text = "Model", Bounds = new Rectangle(18, 304, 140, 22) };
                var mt = new TextBox { Bounds = new Rectangle(170, 300, 260, 24), Text = h.AiCloudModel, MaxLength = 100 };
                var mh = new Label { ForeColor = Ui.Grey, Bounds = new Rectangle(440, 304, 210, 22), UseMnemonic = false };
                var al = new Label { Text = "Address (https)", Bounds = new Rectangle(18, 338, 140, 22) };
                var at = new TextBox { Bounds = new Rectangle(170, 334, 472, 24), Text = h.AiCloudAddress, MaxLength = 200 };
                var kl = new Label { Text = "API key", Bounds = new Rectangle(18, 372, 140, 22) };
                var kt = new TextBox { Bounds = new Rectangle(170, 368, 472, 24), UseSystemPasswordChar = true, MaxLength = 300 };
                var kn = new Label { ForeColor = Ui.Grey, Bounds = new Rectangle(170, 396, 472, 34), UseMnemonic = false, Text = h.AiKeySet ? "A key is saved on the server" + (h.AiKeyId.Length > 0 ? " (key ID " + h.AiKeyId + ")" : "") + ", never shown. Leave this empty to keep it; a new key replaces it." : "Paste the key from the provider's console. It is sent once, encrypted, and never kept on this PC." };
                var note = new Label { ForeColor = Ui.Grey, Bounds = new Rectangle(18, 434, 624, 44), UseMnemonic = false,
                    Text = "The server tests the key first. If the test fails, the local AI stays.", Tag = new More("The server must be allowed to reach the provider's address (company firewall). Free plans have low limits: for many people, use a paid plan.") };
                var err = new Label { ForeColor = Ui.Red, Bounds = new Rectangle(18, 480, 624, 26), UseMnemonic = false };
                var rm = new Button { Text = "Remove key", Bounds = new Rectangle(18, 512, 110, 32), Visible = h.AiKeySet };
                var test = new Button { Text = "Test saved key", Bounds = new Rectangle(134, 512, 130, 32), Visible = h.AiKeySet && h.AiCloudModel.Length > 0 };
                var ok = new Button { Text = "Save", Bounds = new Rectangle(446, 512, 96, 32) };
                var no = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(546, 512, 96, 32) };
                Action fields = () =>
                {
                    var p0 = CloudAi.All[Math.Max(0, pc.SelectedIndex)];
                    foreach (Control c in new Control[] { pl, pc, ml, mt, mh, al, at, kl, kt, kn }) c.Enabled = cl.Selected;
                    at.Enabled = cl.Selected && p0.NeedsAddress; if (!p0.NeedsAddress) at.Text = "";
                    mh.Text = "e.g. " + p0.Example;
                    var same = h.AiKeySet && p0.Id == h.AiProvider && at.Text.Trim().TrimEnd('/') == h.AiCloudAddress;
                    kn.Text = same ? "A key is saved on the server" + (h.AiKeyId.Length > 0 ? " (key ID " + h.AiKeyId + ")" : "") + ", never shown. Leave this empty to keep it; a new key replaces it."
                        : h.AiKeySet ? "The saved key is for " + CloudAi.Label(h.AiProvider) + ": paste the key for " + p0.Label + " (it replaces the saved one)."
                        : "Paste the key from the provider's console. It is sent once, encrypted, and never kept on this PC.";
                };
                local.Chosen += (o, e) => { local.Selected = true; cl.Selected = false; fields(); };
                cl.Chosen += (o, e) => { cl.Selected = true; local.Selected = false; fields(); };
                pc.SelectedIndexChanged += (o, e) => fields();
                at.TextChanged += (o, e) => fields();
                ok.Click += (o, e) =>
                {
                    if (!cl.Selected) { f.DialogResult = DialogResult.OK; return; }
                    // (review) a saved key belongs to the provider it was saved for: another provider needs its own key
                    var pid = CloudAi.All[Math.Max(0, pc.SelectedIndex)].Id;
                    // (the server keeps a key only for the provider AND address it was saved for)
                    var problem = CloudAi.Problem(pid, mt.Text.Trim(), at.Text.Trim(), kt.Text.Trim(), h.AiKeySet && pid == h.AiProvider && at.Text.Trim().TrimEnd('/') == h.AiCloudAddress);
                    if (problem != null) { err.Text = problem; return; }
                    f.DialogResult = DialogResult.OK;
                };
                Func<bool> edited = () => kt.Text.Trim().Length > 0 || mt.Text.Trim() != h.AiCloudModel || at.Text.Trim().TrimEnd('/') != h.AiCloudAddress || CloudAi.All[Math.Max(0, pc.SelectedIndex)].Id != h.AiProvider || cl.Selected != h.UsesCloudAi;
                rm.Click += (o, e) => { removeKey = true; unsaved = edited(); f.DialogResult = DialogResult.OK; };
                test.Click += (o, e) => { testOnly = true; unsaved = edited(); f.DialogResult = DialogResult.OK; };
                f.Controls.AddRange(new Control[] { q, sub, local, cl, pl, pc, ml, mt, mh, al, at, kl, kt, kn, note, err, rm, test, ok, no }); f.CancelButton = no;
                fields();
                var res = Ui.Fit(f).ShowDialog(this);
                cloud = cl.Selected; prov = CloudAi.All[Math.Max(0, pc.SelectedIndex)].Id; model = mt.Text.Trim(); addr = at.Text.Trim().TrimEnd('/');
                if (res == DialogResult.OK && cloud && kt.Text.Trim().Length > 0) key = kt.Text.Trim();
                kt.Text = "";
                if (res != DialogResult.OK) return;
            }
            var l = Link(); if (l == null) { key = null; return; }
            if (unsaved) Msg.Info(this, "AI that plans the questions", "What you changed in the window was not saved: " + (testOnly ? "the test uses the settings saved on the server." : "only the saved key is removed."));
            if (testOnly) { AiSteps(l, new List<AiStep> { new AiStep("ai-test", new string[0], null, "") }, "Testing the cloud AI"); return; }
            if (removeKey)
            {
                if (!Approve("Remove the cloud AI's key from " + Current().Name + "?" + (h.UsesCloudAi ? " The local AI plans the questions again; the AI service restarts. " + Again() : ""), "ai-key", "clear")) return;
                AiSteps(l, new List<AiStep> { new AiStep("ai-key", new[] { "clear" }, null, "clear") }, "Removing the cloud AI's key"); return;
            }
            // (1.4.4) the steps come from CloudAi.Steps (the rehearsal and the tests run the same); "<key>" = the typed key
            var plan = CloudAi.Steps(h, cloud, prov, model, addr, key != null);
            if (plan.Count == 0) { key = null; Say("Already: the local AI plans the questions.", Level.Ok); return; }
            var testOnly2 = plan.Count == 1 && plan[0][0] == "ai-test";
            if (!testOnly2)
            {
                var ask = !cloud ? "Switch " + Current().Name + " back to the local AI? The AI service restarts. " + Again() + " (The cloud AI's key stays saved, to switch back later.)"
                    : "Use the cloud AI (" + CloudAi.Label(prov) + ", " + model + ") on " + Current().Name + "?" + Environment.NewLine + Environment.NewLine
                      + "The question's words and the report's field names will go to " + CloudAi.Label(prov) + " (never data). The server tests the key and model first: if the test fails, the local AI stays. The AI service restarts. " + Again();
                if (!Approve(ask, "ai-engine", cloud ? "api" : "local")) { key = null; return; }
            }
            var steps = new List<AiStep>();
            foreach (var st in plan)
            {
                var sendsKey = st.Length > 2 && st[st.Length - 1] == "<key>";
                var args = st.Skip(1).Take(st.Length - 1 - (sendsKey ? 1 : 0)).ToArray();
                steps.Add(new AiStep(st[0], args, sendsKey ? key + "\n" : null, st[0] == "ai-key" ? "set" : string.Join(" ", args)));
            }
            key = null;
            AiSteps(l, steps, testOnly2 ? "Testing the cloud AI" : cloud ? "Setting up the cloud AI" : "Switching to the local AI");
        }
        // (1.4.6) the table of saved cloud AIs: name, AI, model, key ID (never the key); one in use at a time. Admins add,
        // edit, delete and switch (each change approved; a switch is tested on the server first); viewers only look.
        void CloudAisWindow()
        {
            if (!Free()) return;
            var h = health; if (h == null) { Say("Refresh first.", Level.Notice); return; }
            var l = Link(); if (l == null) return;
            var admin = !h.IsViewer; var server = Current().Name; var changed = false; var working = false;
            var rows = new List<CloudAi.Saved>();
            // (review) what the server uses NOW, from each reading of the table (not the state when the window opened)
            var engine = h.UsesCloudAi ? "api" : "local";
            using (var f = new Form { Font = Font, Text = "Ask My Model - Cloud AIs on " + server, ClientSize = new Size(860, 500), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, ShowInTaskbar = false, BackColor = Color.White })
            {
                var q = new Label { Text = "Cloud AI providers on " + server, Font = Look.F(10.5f, true), Bounds = new Rectangle(18, 14, 824, 24), UseMnemonic = false };
                var sub = new Label { Text = "One provider or the local AI is active at a time.", Tag = new More("The keys stay on the server and are never shown, only their key ID. Before a switch the server tests the cloud AI: if the test fails, nothing changes."), ForeColor = Ui.Grey, Bounds = new Rectangle(18, 40, 824, 24), UseMnemonic = false };
                var lv = Rich(new[] { "Name", "AI", "Model", "Key ID", "In use", "Saved" }, i => { var x = (CloudAi.Saved)i.Tag; return new Look.Entry { Icon = Ico.Cloud, Strong = x.InUse, Title = x.Name, Sub = string.Join("   ·   ", new[] { i.SubItems[1].Text, x.Model, "key " + x.KeyId, i.SubItems[5].Text.Length > 0 ? "saved " + i.SubItems[5].Text : "" }.Where(v => v.Length > 0)), Right = x.InUse ? "In use" : "Saved", Light = x.InUse ? Level.Ok : (Level?)null }; }); lv.MultiSelect = false; lv.Dock = DockStyle.None; lv.Bounds = new Rectangle(18, 80, 824, 300);
                var now = new Label { Bounds = new Rectangle(18, 388, 824, 22), UseMnemonic = false, Font = Look.F(9.5f, true) };
                var status = new Label { Bounds = new Rectangle(18, 412, 824, 22), ForeColor = Ui.Grey, UseMnemonic = false };
                var add = new Button { Text = "Add...", Bounds = new Rectangle(18, 448, 90, 32) };
                var edit = new Button { Text = "Edit...", Bounds = new Rectangle(114, 448, 90, 32) };
                var del = new Button { Text = "Delete", Bounds = new Rectangle(210, 448, 90, 32) };
                var use = new Button { Text = "Activate", Bounds = new Rectangle(322, 448, 110, 32) };
                var local = new Button { Text = "Use local AI", Bounds = new Rectangle(438, 448, 110, 32) };
                var test = new Button { Text = "Test", Bounds = new Rectangle(554, 448, 80, 32) };
                var close = new Button { Text = "Close", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(752, 448, 90, 32) };
                f.Controls.AddRange(new Control[] { q, sub, lv, now, status, add, edit, del, use, local, test, close }); f.CancelButton = close; Ui.Usable(f, add, use, edit, del, test, local);
                // (1.4.8, the owner: viewers never see action buttons: none of these is ever enabled for them)
                tips.SetToolTip(use, "Plan the questions with the selected cloud AI (tested on the server first)");
                tips.SetToolTip(local, "Plan the questions on this server again (the saved cloud AIs stay)");
                tips.SetToolTip(test, "Ask the cloud AI in use one test question");
                Func<CloudAi.Saved> sel = () => lv.SelectedItems.Count == 1 ? lv.SelectedItems[0].Tag as CloudAi.Saved : null;
                Action buttons = () =>
                {
                    var s = sel(); var cloudOn = rows.Any(x => x.InUse) || engine == "api";
                    add.Enabled = admin && !working && rows.Count < 20; edit.Enabled = del.Enabled = admin && !working && s != null;
                    use.Enabled = admin && !working && s != null && !s.InUse; local.Enabled = admin && !working && cloudOn; test.Enabled = admin && !working && rows.Any(x => x.InUse);
                    close.Enabled = !working;
                };
                Action fill = () =>
                {
                    var keep = sel() == null ? null : sel().Id;
                    lv.BeginUpdate(); lv.Items.Clear();
                    foreach (var r in rows)
                    {
                        var it = new ListViewItem(new[] { r.Name, CloudAi.Label(r.Provider) + (r.Address.Length > 0 ? " (" + r.Address.Replace("https://", "") + ")" : ""), r.Model, r.KeyId, r.InUse ? "● In use" : "",
                            r.When.Length > 0 ? Words.Stamp(DateTime.Parse(r.When, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal), TimeZoneInfo.Local, DateTime.UtcNow, true) : "" }) { Tag = r };
                        lv.Items.Add(it); if (r.Id == keep) it.Selected = true;
                    }
                    lv.EndUpdate();
                    var u = rows.FirstOrDefault(x => x.InUse);
                    now.Text = u != null ? ""
                        : engine == "api" ? "Active: a cloud AI configured outside this list" : "Active: local AI (on this server)";
                    if (rows.Count == 0) status.Text = admin ? "No cloud AI saved yet: Add... saves one (its name, the AI, the model and its API key)." : "No cloud AI saved yet.";
                    buttons();
                };
                // one server call off the window's thread (the window stays responsive; it can't be closed meanwhile)
                Action<string, Func<Tuple<int, string>>, Action<Tuple<int, string>>> work = (words, job, done) =>
                {
                    working = true; buttons(); status.Text = words; f.UseWaitCursor = true;
                    Task.Run(job).ContinueWith(t =>
                    {
                        if (f.IsDisposed) return;
                        f.BeginInvoke((Action)(() =>
                        {
                            working = false; f.UseWaitCursor = false;
                            done(t.IsFaulted ? Tuple.Create(-1, t.Exception.GetBaseException().Message) : t.Result); buttons();
                        }));
                    });
                };
                Action load = null;
                load = () => work("Reading the saved cloud AIs from " + server + "...", () => l.Act("ai-profiles", new string[0], null, 30000), r =>
                {
                    if (r.Item1 != 0) { status.Text = "Could not read them: " + Plain(r.Item2).Split('\n')[0]; return; }
                    rows = CloudAi.ParseSaved(r.Item2); var en = CloudAi.ParseEngine(r.Item2); if (en.Length > 0) engine = en; status.Text = rows.Count + " saved (at most 20)."; fill();
                });
                // a change: approved, run, recorded (never with the key), the table read again
                Action<string, string[], string, string, string> change = (action, args, input, given, words) =>
                {
                    work(words + " on " + server + "...", () => input != null ? l.ActText(action, args, input, 360000) : l.Act(action, args, null, 360000), r =>
                    {
                        var text = Plain(r.Item2); changed = true;
                        var tw = text.Contains("{") ? CloudAi.TestWords(r.Item2).Item2 : text;
                        Record(action, given, r.Item1 == 0, r.Item1 == 0 ? text : tw);
                        if (r.Item1 != 0) Msg.Said(f, false, "Cloud AIs", "It did not work." + Environment.NewLine + Environment.NewLine + tw);
                        status.Text = r.Item1 == 0 ? words + ": done." : words + ": did not work.";
                        load();
                    });
                };
                f.FormClosing += (o, e) => { if (working) e.Cancel = true; };
                lv.SelectedIndexChanged += (o, e) => buttons();
                lv.DoubleClick += (o, e) => { if (edit.Enabled) edit.PerformClick(); };
                add.Click += (o, e) =>
                {
                    string n, p, m, a, k;
                    if (!SavedForm(f, null, rows, out n, out p, out m, out a, out k)) return;
                    if (!Approve("Save the cloud AI \"" + n + "\" (" + CloudAi.Label(p) + ", " + m + ") on " + server + "? Its key is kept on the server only, never shown again. It is not used until you choose Use this one.", "ai-profile-add", n)) { k = null; return; }
                    var input = CloudAi.SavedInput(n, p, m, a, k); k = null;
                    change("ai-profile-add", new string[0], input, n + " (" + p + " " + m + ")", "Saving " + n);
                };
                edit.Click += (o, e) =>
                {
                    var s = sel(); if (s == null) return;
                    string n, p, m, a, k;
                    if (!SavedForm(f, s, rows.Where(x => x.Id != s.Id), out n, out p, out m, out a, out k)) return;
                    if (!Approve("Change the saved cloud AI \"" + s.Name + "\" on " + server + "?" + (s.InUse ? " It is in use: the server tests the change first (if the test fails, nothing changes); the AI service restarts. " + Again() : ""), "ai-profile-edit", s.Name)) { k = null; return; }
                    var input = CloudAi.SavedInput(n, p, m, a, k); k = null;
                    change("ai-profile-edit", new[] { s.Id }, input, n + " (" + p + " " + m + ")", "Changing " + s.Name);
                };
                del.Click += (o, e) =>
                {
                    var s = sel(); if (s == null) return;
                    if (!Approve("Delete the saved cloud AI \"" + s.Name + "\" (key ID " + s.KeyId + ") from " + server + "? Its key is removed from the server." + (s.InUse ? " It is in use: the local AI plans the questions again; the AI service restarts. " + Again() : ""), "ai-profile-delete", s.Name)) return;
                    change("ai-profile-delete", new[] { s.Id }, null, s.Name + " (key " + s.KeyId + ")", "Deleting " + s.Name);
                };
                use.Click += (o, e) =>
                {
                    var s = sel(); if (s == null || s.InUse) return;
                    if (!Approve("Use the cloud AI \"" + s.Name + "\" (" + CloudAi.Label(s.Provider) + ", " + s.Model + ") on " + server + "?" + Environment.NewLine + Environment.NewLine
                        + "The question's words and the report's field names will go to " + CloudAi.Label(s.Provider) + " (never data). The server tests it first: if the test fails, nothing changes. The AI service restarts. " + Again(), "ai-profile-use", s.Name)) return;
                    change("ai-profile-use", new[] { s.Id }, null, s.Name + " (" + s.Provider + " " + s.Model + ")", "Switching to " + s.Name);
                };
                local.Click += (o, e) =>
                {
                    if (!Approve("Switch " + server + " back to the local AI? The AI service restarts. " + Again() + " (The saved cloud AIs stay, to switch back later.)", "ai-engine", "local")) return;
                    change("ai-engine", new[] { "local" }, null, "local", "Switching to the local AI");
                };
                test.Click += (o, e) => work("Testing the cloud AI in use on " + server + "...", () => l.Act("ai-test", new string[0], null, 60000), r =>
                {
                    var tw = CloudAi.TestWords(r.Item2); Record("ai-test", "", r.Item1 == 0 && tw.Item1, tw.Item2);
                    status.Text = tw.Item2; Msg.Said(f, r.Item1 == 0 && tw.Item1, "Test the cloud AI", tw.Item2);
                });
                f.Shown += (o, e) => load();
                buttons();
                Ui.Fit(f).ShowDialog(this);
            }
            if (changed) RefreshStatus();
        }
        // (1.4.6) add or change one saved cloud AI: name, AI, model, address, key (editing: an empty key keeps the saved one,
        // only for the same AI and address). The key goes from here to the server's standard input, nowhere else.
        bool SavedForm(IWin32Window owner, CloudAi.Saved old, IEnumerable<CloudAi.Saved> others, out string name, out string prov, out string model, out string addr, out string key)
        {
            name = prov = model = addr = key = null;
            using (var f = new Sheet(old == null ? "Add a cloud AI" : "Change " + old.Name, old == null ? "Saved on the server. Not active until you select it." : "The server tests a change before it is used.", 520))
            {
                var nt = new TextBox { MaxLength = 40, Text = old == null ? "" : old.Name }; f.Add(new Field("Name", nt, "Display name, for example Groq large."));
                var pc = new Drop(); foreach (var x in CloudAi.All) pc.Items.Add(x.Label); pc.SelectedIndex = Math.Max(0, Array.FindIndex(CloudAi.All, x => x.Id == (old == null ? "groq" : old.Provider)));
                var mt = new TextBox { MaxLength = 100, Text = old == null ? "" : old.Model }; var model_ = new Field("Model", mt, " "); f.Add(new Pair(new Field("Provider", pc), model_, 0.42));
                var at = new TextBox { MaxLength = 200, Text = old == null ? "" : old.Address }; var adr = f.Add(new Field("Address", at, "Starts with https://"));
                var kt = new TextBox { UseSystemPasswordChar = true, MaxLength = 300 }; var kf = f.Add(new Field("API key", kt, " ", "It is sent once, over the encrypted connection, and kept on the server only. It is never shown again, and never kept on this PC. You recognise it by its key ID."));
                var err = new Label { ForeColor = Ui.Red, UseMnemonic = false, Font = Look.F(9f), Height = S(36) }; f.Add(err); f.Shown_(err, false);
                var ok = f.Do(old == null ? "Save" : "Save changes", null, true); f.AcceptButton = ok; f.Buttons("", ok, f.Close_("Cancel"));
                Func<string> pid = () => CloudAi.All[Math.Max(0, pc.SelectedIndex)].Id;
                Func<bool> keyKept = () => old != null && CloudAi.SameTarget(old.Provider, old.Address, pid(), at.Text);
                Action fields = () =>
                {
                    var p0 = CloudAi.Of(pid()); model_.Help = "For example " + p0.Example; adr.Label_ = p0.NeedsAddress ? "Address" : "Address (only if you use another one)";
                    kf.Help = old == null ? "From the provider's website. Kept on the server only." : keyKept() ? "Leave it empty to keep the saved key (key ID " + old.KeyId + ")." : "Another provider or address needs its own key.";
                };
                pc.SelectedIndexChanged += (o, e) => fields(); at.TextChanged += (o, e) => fields();
                ok.Click += (o, e) =>
                {
                    var problem = CloudAi.SavedProblem(nt.Text, pid(), mt.Text.Trim(), at.Text.Trim(), kt.Text.Trim(), keyKept(), others);
                    if (problem != null) { err.Text = problem; f.Shown_(err, true); f.Arrange(true); return; }
                    f.DialogResult = DialogResult.OK;
                };
                fields();
                var res = f.Open(owner);
                if (res == DialogResult.OK) { name = nt.Text.Trim(); prov = pid(); model = mt.Text.Trim(); addr = at.Text.Trim().TrimEnd('/'); key = kt.Text.Trim(); }
                kt.Text = "";
                return res == DialogResult.OK;
            }
        }
        // (1.4.4) the AI page's Remove link: the key off the server (and back to the local AI when the cloud was in use)
        void RemoveAiKey()
        {
            if (!Free()) return;
            var h = health; if (h == null || h.IsViewer || !h.AiKeySet) return;
            if (!Approve("Remove the cloud AI's key" + (h.AiKeyId.Length > 0 ? " (key ID " + h.AiKeyId + ")" : "") + " from " + Current().Name + "?" + (h.UsesCloudAi ? " The local AI plans the questions again; the AI service restarts. " + Again() : ""), "ai-key", "clear")) return;
            var l = Link(); if (l == null) return;
            AiSteps(l, new List<AiStep> { new AiStep("ai-key", new[] { "clear" }, null, "clear") }, "Removing the cloud AI's key");
        }
        sealed class AiStep { public string Action, Input, Given; public string[] Args; public AiStep(string a, string[] args, string input, string given) { Action = a; Args = args; Input = input; Given = given; } }
        // the steps one after another (stops at the first that fails); each recorded without the key
        void AiSteps(ServerLink l, List<AiStep> steps, string title)
        {
            Busy(true, title + " on " + Current().Name + "...");
            Task.Run(() =>
            {
                var done = new List<Tuple<AiStep, int, string>>();
                foreach (var s in steps)
                {
                    Tuple<int, string> r;
                    try { r = s.Input != null ? l.ActText(s.Action, s.Args, s.Input, 360000) : l.Act(s.Action, s.Args, null, 360000); }
                    catch (Exception e) { r = Tuple.Create(-1, e.Message); }
                    s.Input = null;
                    done.Add(Tuple.Create(s, r.Item1, r.Item2));
                    if (r.Item1 != 0) break;
                }
                foreach (var s in steps) s.Input = null;   // (review) the key never stays in a step that did not run
                return done;
            }).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var done = t.IsFaulted ? new List<Tuple<AiStep, int, string>>() : t.Result;
                var lines = new List<string>(); var allOk = !t.IsFaulted && done.Count == steps.Count && done.All(x => x.Item2 == 0);
                foreach (var d in done)
                {
                    var text = Plain(d.Item3);
                    if (d.Item1.Action == "ai-test" || (d.Item1.Action == "ai-engine" && d.Item2 != 0 && text.Contains("did not work, so the local AI stays")))
                    {
                        var tw = CloudAi.TestWords(d.Item3);
                        Record(d.Item1.Action, d.Item1.Given, d.Item2 == 0 && tw.Item1, tw.Item2);
                        lines.Add(tw.Item2);
                    }
                    else { Record(d.Item1.Action, d.Item1.Given, d.Item2 == 0, text); lines.Add((d.Item2 == 0 ? "" : "Not done: ") + text); }
                }
                if (t.IsFaulted) lines.Add(t.Exception.GetBaseException().Message);
                var msg = string.Join(Environment.NewLine, lines.Where(x => x.Length > 0));
                Say(title + (allOk ? ": done." : ": did not work."), allOk ? Level.Ok : Level.Problem);
                Msg.Said(this, allOk, "AI that plans the questions", (allOk ? "Done." : "It did not work.") + (msg.Length > 0 ? Environment.NewLine + Environment.NewLine + msg : ""));
                RefreshStatus();
            }));
        }

        // (1.4.0) which visual this server's reports use (kept on the server, so every admin's panel shows the same).
        // Both visuals keep working either way: it decides what the panel shows and reminds.
        void VisualType()
        {
            if (!Free()) return;
            var h = health; if (h == null) { Say("Refresh first.", Level.Notice); return; }
            if (h.VisualMode.Length == 0) { Msg.Info(this, "Visual type", Current().Name + " runs a release before 2.2.42, which does not keep the visual type: install the server update first (Install update...)."); return; }
            // (1.4.2) two option cards, readable in full, with a hover look (it was a narrow drop-down list)
            string v = null;
            using (var f = new Form { Font = Font, Text = "Ask My Model - Visual type", ClientSize = new Size(640, 372), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, ShowInTaskbar = false, BackColor = Color.White })
            {
                var q = new Label { Text = "Which visual do the reports on " + Current().Name + " use?", Font = Look.F(10.5f, true), Bounds = new Rectangle(18, 14, 604, 24) };
                var sub = new Label { Text = "Both visuals keep working on this server either way: this decides what the panel shows and reminds you to do.", ForeColor = Ui.Grey, Bounds = new Rectangle(18, 40, 604, 22) };
                var stamped = new ChoiceCard { Title = "Ask My Model (Service): the address is built in", Detail = "Prepare visual makes the visual on this PC with this server's address inside it. Import it into each report and publish. After the address changes, prepare it again.", Bounds = new Rectangle(18, 72, 604, 104), Selected = !h.AddressVisual };
                var typed = new ChoiceCard { Title = "Ask My Model: the address is typed in the visual", Detail = "One visual file for every server. In each report: Format > Connection > Server address. Visual address shows the address with Copy. After the address changes, type the new one.", Bounds = new Rectangle(18, 186, 604, 104), Selected = h.AddressVisual };
                stamped.Chosen += (o, e) => { stamped.Selected = true; typed.Selected = false; };
                typed.Chosen += (o, e) => { typed.Selected = true; stamped.Selected = false; };
                var ok = new Button { Text = "Save", DialogResult = DialogResult.OK, Bounds = new Rectangle(426, 324, 96, 32) };
                var no = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(526, 324, 96, 32) };
                f.Controls.AddRange(new Control[] { q, sub, stamped, typed, ok, no }); f.AcceptButton = ok; f.CancelButton = no;
                if (Ui.Fit(f).ShowDialog(this) != DialogResult.OK) return;
                v = typed.Selected ? "address" : "stamped";
            }
            var pick = v == "address" ? "Ask My Model (address typed in the visual)" : "Ask My Model (Service) (address built in)";
            if (v == h.VisualMode) { Say("Already: " + pick + ".", Level.Ok); return; }
            var l = Link(); if (l == null) return;
            Tuple<int, string> r;
            try { r = Wait(this, "Saving the visual type on " + Current().Name + "...", () => l.Act("visual-mode", new[] { v }, null, 30000)); }
            catch (Exception e) { r = Tuple.Create(-1, e.Message); }
            Record("visual-mode", v, r.Item1 == 0, r.Item1 == 0 ? "" : Plain(r.Item2));
            if (r.Item1 != 0) { Msg.Warning(this, "Visual type", "It did not work." + Environment.NewLine + Environment.NewLine + Plain(r.Item2)); return; }
            Say("Visual type: " + pick + ".", Level.Ok);
            RefreshStatus();
        }

        // the visual for this server's public address, made here and kept here (visual\stamped on this PC)
        void PrepareVisual()
        {
            if (!Free()) return;
            var l = Link(); if (l == null) return;
            Busy(true, "Preparing the visual on this PC...");
            Task.Run(() =>
            {
                var r = l.Act("status", null, null, 30000);
                if (r.Item1 != 0) return new Engine.StampResult { Error = "The server could not be asked for its address: " + (r.Item1 == -1 ? "it did not answer in time" : Masker.Mask(ServerRules.SshProblem(r.Item2) ?? "the connection ended with " + r.Item1)) + ". Nothing was prepared." };
                var st = ServerStatus.Parse(r.Item2);
                string url; st.TryGetValue("public_url", out url);
                if (string.IsNullOrEmpty(url) || !ServerRules.UrlRe.IsMatch(url)) return new Engine.StampResult { Error = "The server has no public address yet (Address... first)." };
                url = url.TrimEnd('/');
                // (security review) the public address is written in a file the bridge's own account can change: the
                // visual is made only for the address the server's tunnel really gives (the fixed one, or the temporary
                // tunnel's), so a changed file can't send viewers somewhere else
                var hs = Health.From(st, null);
                var real = hs.Mode == "fixed" ? hs.FixedAddress : hs.Mode == "temporary" ? (hs.TunnelUrl ?? "").TrimEnd('/') : hs.Mode == "web" ? hs.WebAddress : hs.Mode.Length == 0 ? url : "";
                if (real != url) return new Engine.StampResult { Error = "The server's public address (" + url + ") is not the address its tunnel gives (" + (real.Length > 0 ? real : "none") + "). Nothing was prepared: Address... first, and check who changed it (Activity > Change history)." };
                return eng.PrepareVisualFor(url);
            }).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var r = t.IsFaulted ? new Engine.StampResult { Error = t.Exception.GetBaseException().Message } : t.Result;
                Record("prepare-visual", r.Url ?? "", r.Error == null, r.Error ?? r.Version);
                // (1.2.1) the footer said "Preparing the visual on this PC..." until the next action
                Say(r.Error == null ? "Visual " + r.Version + " prepared on this PC." : "The visual was not prepared.", r.Error == null ? Level.Ok : Level.Problem);
                if (r.Error != null) { Msg.Warning(this, "Prepare visual", r.Error); return; }
                Render();
                // (1.2.3) the folder can be opened from here again (the full Control Panel had an Open folder button)
                if (Msg.Confirm(this, "The visual is ready", Path.GetFileName(r.File) + Environment.NewLine + "Made for " + r.Url.Replace("https://", "") + Environment.NewLine + Environment.NewLine + "Next: in Power BI Desktop, import it into each report (Build (before: Visualizations) > ... > Import a visual from a file), then publish.", "Open the folder", "Close", false, MsgKind.Success)) OpenVisualFolder(r.File);
            }));
        }

        // (1.2.3) the folder of the visuals prepared on this PC, with the given (or the newest) one selected
        void OpenVisualFolder(string file)
        {
            try
            {
                var dir = eng.P.StampedDir; Directory.CreateDirectory(dir);
                if (string.IsNullOrEmpty(file) || !File.Exists(file))
                    file = new DirectoryInfo(dir).GetFiles("*.pbiviz").OrderByDescending(f => f.LastWriteTimeUtc).Select(f => f.FullName).FirstOrDefault();
                if (file != null) Process.Start("explorer.exe", "/select,\"" + file + "\"");
                else { Process.Start("explorer.exe", "\"" + dir + "\""); Say("No visual prepared on this PC yet: select Prepare visual.", Level.Notice); }
            }
            catch (Exception e) { Say("The folder could not be opened: " + e.Message, Level.Problem); }
        }

        // ------------------------------------------------------------------------------------------------ updates
        void InstallUpdate()
        {
            if (!Free()) return;
            string kit;
            var windows = health != null ? health.IsWindows : Current() != null && Current().IsWindows;
            var pattern = ServerPlatform.KitPattern(windows);
            using (var d = new OpenFileDialog { Title = "Choose the server update for " + (windows ? "a WINDOWS" : "a LINUX") + " server", Filter = "Ask My Model " + (windows ? "Windows" : "Linux") + " server update (" + pattern + ")|" + pattern })
            {
                var start = ServerPlatform.KitDir(state.KitFolder, windows, Directory.Exists);
                if (start.Length > 0 && Directory.Exists(start)) { d.InitialDirectory = start; if (newer != null) d.FileName = pattern.Replace("*", newer); }   // (the newest one for this kind of server is filled in)
                if (d.ShowDialog(this) != DialogResult.OK) return;
                kit = d.FileName;
            }
            state.KitFolder = ServerPlatform.KitRoot(kit); try { ServerLink.SaveState(eng.P, state); } catch { }
            // (1.4.0) a Linux kit never goes to a Windows server, nor the other way (the server refuses it too)
            if (!ServerPlatform.KitFits(kit, windows))
            {
                Record("update", Path.GetFileName(kit), false, "refused here: not a " + (windows ? "Windows" : "Linux") + " server kit");
                Msg.Warning(this, "Install update", Current().Name + " is a " + (windows ? "WINDOWS" : "LINUX") + " server: choose " + (windows ? "Ask-My-Model-ServerKit-Windows-<version>.tar.gz" : "Ask-My-Model-ServerKit-<version>.tar.gz (not the Windows one)") + ". Nothing was sent."); return;
            }
            string sum; try { sum = Wait(this, "Checking the update file...", () => ServerRules.Sha256OfFile(kit)); } catch (Exception e) { Msg.Problem(this, "The update file can't be read", e.Message); return; }
            var sumFile = kit + ".sha256";
            if (File.Exists(sumFile) && !File.ReadAllText(sumFile).Trim().StartsWith(sum, StringComparison.OrdinalIgnoreCase))
            {
                Record("update", Path.GetFileName(kit), false, "refused here: the file does not match its .sha256 (damaged or changed)");
                Msg.Warning(this, "Install update", "This file does not match its checksum file (" + Path.GetFileName(sumFile) + "): it is damaged or was changed. Nothing was sent."); return;
            }
            var builtSig = kit + ".sig";
            if (!File.Exists(builtSig) && !state.HasApproval)
            {
                Msg.Info(this, "Install update", "Set up the approval key first (Approval key...). The server installs only updates approved with it."); return;
            }
            var version = ServerPlatform.KitVersion(kit) ?? "";
            string key = null;
            if (state.Unreadable) { Msg.Warning(this, "Install update", "This PC's approval file can't be read: updates are locked. Set up the approval key again (Approval key...)."); return; }
            if (File.Exists(builtSig) && state.HasApproval)
            {
                // (a kit signed when it was built is still approved here: the password is asked for every update)
                var bpw = Password("Install update", "Install " + Path.GetFileName(kit) + " (signed when it was built) on " + Current().Name + "?" + Environment.NewLine + UpdateWords(kit) + Environment.NewLine + Environment.NewLine + "Approval password:", false);
                if (bpw == null) return;
                if (OpenKey(this, bpw) == null)
                { Record("update", version, false, "refused here: wrong approval password"); Msg.Warning(this, "Ask My Model", "Incorrect approval password. Nothing was sent."); return; }
            }
            else if (!File.Exists(builtSig))
            {
                var pw = Password("Install update", "Install " + Path.GetFileName(kit) + " on " + Current().Name + "?" + Environment.NewLine + UpdateWords(kit) + " The server checks the approval, backs up, switches, and rolls back automatically if the new release does not respond. Everyone signed in must sign in again."
                    + Environment.NewLine + Environment.NewLine + "Approval password:", false);
                if (pw == null) return;
                key = OpenKey(this, pw);
                if (key == null) { Record("update", version, false, "refused here: wrong approval password"); Msg.Warning(this, "Ask My Model", "Incorrect approval password. Nothing was sent."); return; }
            }
            // (1.4.7) the same lock as every other risky action (a kit signed when it was built went past it)
            else if (Locked() != null)
            { Record("update", version, false, "refused here: risky actions are locked"); Msg.Warning(this, "Install update", Locked() + " Updates are locked. Set up the approval key again (Approval key...). Nothing was sent."); return; }
            else if (!Msg.Confirm(this, "Install update", "Install " + Path.GetFileName(kit) + " (signed when it was built) on " + Current().Name + "? " + UpdateWords(kit), "Install", "Cancel", false)) return;
            var l = Link(); if (l == null) return;
            Busy(true, "Sending the update to " + Current().Name + " over the secure connection...");
            Task.Run(() =>
            {
                string work = null;
                try
                {
                    var sig = builtSig;
                    if (key != null) { work = ServerLink.NewWorkDir(); sig = Path.Combine(work, "kit.sig"); ServerLink.SignKit(key, kit, sig); }
                    var a = l.Act("receive-kit", new[] { sum }, kit, 30 * 60 * 1000); if (a.Item1 != 0) return a;
                    var b = l.Act("receive-sig", new[] { sum }, sig, 60000); if (b.Item1 != 0) return b;
                    return l.Act("update", new[] { sum }, null, 40 * 60 * 1000);   // (longer than the server itself allows it)
                }
                finally { key = null; if (work != null) ServerLink.WipeDir(work); }
            }).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                var ok = !t.IsFaulted && t.Result.Item1 == 0;
                var text = t.IsFaulted ? t.Exception.GetBaseException().Message : Plain(t.Result.Item2);
                Record("update", version, ok, text);
                if (!ok && text.Contains("trusts no kit-signing key"))
                    text = "This server does not trust your approval key yet. Select Approval key... > Register, then install the update again." + Environment.NewLine + Environment.NewLine + text;
                else if (!ok && text.Contains("not an action: trust-kit-key"))
                    text = "This server's release is too old for this." + Environment.NewLine + text;
                Say(ok ? "Update installed on " + Current().Name + "." : text.Contains(ServerRules.Lost) ? "No answer came. The update may still be running." : "The update was not installed.", ok ? Level.Ok : Level.Problem);
                Msg.Said(this, ok, "Install update", (ok ? "Update installed." : "The update was not installed.") + Environment.NewLine + Environment.NewLine + text);
                RefreshStatus();
            }));
        }

        // The approval key: make it (with its password), change its password, give it to the server, save it as a file.
        void ApprovalKeyWindow()
        {
            if (!Free()) return;
            using (var f = new Sheet("Approval key", "Required to approve updates and changes.", 600, "Its password is asked before every risky action: restart, sign out everyone, go back, switch the AI model, upgrades and updates. It is never stored. If you forget it, make a new key; a server that already trusts the old one must then be told at the server: " + ServerPlatform.AccessTool(health, "kit-key") + "."))
            {
                var make = f.Do("Set up...", null, true); var give = f.Do("Register", null, true); var change = f.Do("Change...", null); var save = f.Do("Save...", null); var fresh = f.Do("Replace...", null); var copy = f.Do("Copy", null);
                copy.Click += (s, a) => { try { Clipboard.SetText(state.ApprovalFingerprint ?? ""); copy.Text = "Copied"; } catch (Exception e) { Msg.Info(f, "It could not be copied", e.Message); } };
                var none = f.Add(new Setting("Not set up on this PC yet", "Create a password to protect your approval key.", make));
                var mine = f.Add(new Setting("Key fingerprint", "", copy, "Key fingerprint. Compare it with the value shown on the server.")); var server = f.Add(new Setting(Current() == null ? "The server" : Current().Name, "", give));
                var word = f.Add(new Setting("Password", "Changing the password keeps the key.", change)); var file = f.Add(new Setting("Key file", "Public key, for manual setup on a server.", save)); var renew = f.Add(new Setting("New key", "Use this if your password was compromised. The current password is required.", fresh));
                f.Buttons("", f.Close_());
                Action show = () =>
                {
                    var has = state.HasApproval; f.Shown_(none, !has); foreach (var x in new Control[] { mine, word, file, renew }) f.Shown_(x, has); f.Shown_(server, has && Current() != null); mine.Say = has ? state.ApprovalFingerprint : ""; copy.Text = "Copy";
                    var kk = health == null ? null : health.KitKey; var nobody = health != null && (health.HasKitKeys ? health.KitKeys.Count == 0 : string.IsNullOrEmpty(kk)); var trusts = health != null && !nobody && health.Trusts(state.ApprovalFingerprint);
                    server.Say = Current() == null ? "" : health == null ? "Select Refresh in the panel to see whether it knows this key." : nobody ? "Your key isn't registered on this server." : trusts ? "Registered and trusted." : "Trusts another key (" + kk + "). Updates from this PC are refused.";
                    server.Ink = health == null || trusts ? Ui.Grey : nobody ? Ui.Amber : Ui.Red; give.Enabled = has && Current() != null && !trusts; f.Arrange(true);
                };
                Action making = () =>
                {
                    // (1.6.5) as the file says now: a second panel may have made the key meanwhile
                    var fresh_ = ServerLink.LoadState(eng.P); if (!fresh_.Unreadable) state = fresh_;
                    if (state.HasApproval)
                    {
                        if (!Msg.Confirm(f, "Ask My Model", "Replace the approval key? The current key stops working on this PC. Servers continue to trust it until you replace it there (" + ServerPlatform.AccessTool(health, "kit-key") + ").", "Make a new key", "Cancel", true)) return;
                        // (security review: replacing the key without the current password would let anyone at this PC pass the lock)
                        var cur = Password("Make a new key", "The CURRENT approval password. Forgotten? The documentation shows the way: Locked out.", false); if (cur == null) return;
                        if (OpenKey(f, cur) == null) { Record("approval-key", "", false, "refused here: wrong approval password"); Msg.Info(f, "Ask My Model", "Incorrect approval password. Nothing was changed. Forgotten? The documentation shows the way: Locked out."); return; }
                    }
                    var pw = Password("Approval password", "Choose the approval password (at least " + ApprovalKey.MinPassword + " characters). Only you should know it: it is asked before updates and risky actions.", true);
                    if (pw == null) return;
                    try { var ns = new PanelState { KitFolder = state.KitFolder, LiveRefresh = state.LiveRefresh, MenuSmall = state.MenuSmall, Groups = state.Groups, SideWidth = state.SideWidth, InfoWidth = state.InfoWidth }; ServerLink.MakeApprovalKey(eng.P, ns, pw); ServerLink.SaveState(eng.P, ns); state = ns; Record("approval-key", state.ApprovalFingerprint, true, "made on this PC"); }
                    catch (Exception e) { Msg.Info(f, "Ask My Model", "The approval key could not be made: " + e.Message); }
                    show(); Render();
                };
                make.Click += (s, a) => making(); fresh.Click += (s, a) => making();
                change.Click += (s, a) =>
                {
                    var old = Password("Change password", "The current approval password:", false); if (old == null) return;
                    var key = OpenKey(f, old);
                    if (key == null) { Msg.Info(f, "Ask My Model", "Incorrect approval password."); return; }
                    var pw = Password("Change password", "The new approval password (at least " + ApprovalKey.MinPassword + " characters):", true); if (pw == null) return;
                    try { state.ApprovalLocked = ServerLink.Protect(ApprovalKey.Lock(key, pw)); ServerLink.SaveState(eng.P, state); Record("approval-key", state.ApprovalFingerprint, true, "password changed (same key)"); Msg.Info(f, "Ask My Model", "Password changed. The key is the same: servers that trust it keep trusting it."); }
                    catch (Exception e) { Msg.Info(f, "Ask My Model", e.Message); }
                };
                give.Click += (s, a) => { GiveKey(f); show(); };
                save.Click += (s, a) =>
                {
                    using (var d = new SaveFileDialog { FileName = "askmymodel-approval.pub", Filter = "Public key (*.pub)|*.pub" })
                        if (d.ShowDialog(f) == DialogResult.OK)
                        {
                            File.WriteAllText(d.FileName, state.ApprovalPublic + "\n", new UTF8Encoding(false));
                            Msg.Info(f, "Ask My Model", "Saved (it is the PUBLIC half: not a secret)." + Environment.NewLine + Environment.NewLine + "On a server that already trusts another key, or runs a release before 2.2.29: copy it there with WinSCP and run in PuTTY:"
                                + Environment.NewLine + ServerPlatform.KitKeyCommand(health, Path.GetFileName(d.FileName)));
                        }
                };
                show(); f.Open(this);
            }
        }
        // the server trusts the approval key only while it trusts none (trust on first use, kit 2.2.29)
        void GiveKey(IWin32Window owner)
        {
            var l = Link(); if (l == null) return;
            Tuple<int, string> r;
            try { r = Wait(owner, "Giving the approval key to " + Current().Name + "...", () => l.ActText("trust-kit-key", null, state.ApprovalPublic + "\n", 60000)); }
            catch (Exception e) { r = Tuple.Create(-1, e.Message); }
            var ok = r.Item1 == 0; var text = Plain(r.Item2);
            Record("trust-kit-key", state.ApprovalFingerprint, ok, text);
            if (!ok && text.Contains("not an action"))
                text = Current().Name + " runs a release before 2.2.29, which cannot take the key from the panel. One last time at the server: copy the key file (Key file > Save...) with WinSCP and run in PuTTY:"
                    + Environment.NewLine + ServerPlatform.KitKeyCommand(health, "askmymodel-approval.pub") + Environment.NewLine + "(or install update 2.2.29 there with sudo ./update.sh, then select this button again).";
            Msg.Said(owner, ok, "Approval key", (ok ? "" : "It did not work." + Environment.NewLine + Environment.NewLine) + text);
            RefreshStatus();
        }

        // ------------------------------------------------------------------------------------------------ logs
        void LoadLogs()
        {
            if (!Free()) return;
            var l = Link(); if (l == null) return;
            // (1.3.1) by the list's position, never its words: 1.3.0 renamed "AI bridge" to "AI service" and its log came from
            // the internet link (the owner's live test)
            var src = logSource.Text; var kind = logSource.SelectedIndex == 1 ? "ollama" : logSource.SelectedIndex == 2 ? "tunnel" : "bridge";
            Busy(true, "Reading the " + src.ToLowerInvariant() + "'s log...");
            Task.Run(() =>
            {
                if (kind == "bridge")
                {
                    var json = l.AdminRequest("GET", "/api/admin/logs?lines=1000", null, 30000);
                    return ServerLogs.Bridge(MiniJson.List(MiniJson.Parse(json), "lines").Select(x => x as string).Where(x => x != null));
                }
                var r = l.Act("logs", new[] { kind, "1000" }, null, 30000);
                if (r.Item1 != 0) throw new InvalidOperationException(Plain(r.Item2));
                return ServerLogs.Service(r.Item2.Replace("\r", "").Split('\n'));
            }).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                if (t.IsFaulted) { Say("The log could not be read: " + t.Exception.GetBaseException().Message, Level.Problem); return; }
                logRows = t.Result; logRowsSource = src;
                if (kind == "bridge") bridgeRows = logRows;
                var first = logRows.Where(r => r.TimeUtc != null).Select(r => r.TimeUtc.Value).DefaultIfEmpty().Min();
                logInfo.Text = logRows.Count + " entries" + (first != default(DateTime) ? " since " + Words.Stamp(first, TimeZoneInfo.Local, DateTime.UtcNow) : "") + " (loaded " + DateTime.Now.ToString("HH:mm", CultureInfo.InvariantCulture) + ")";
                ShowLogs(); Say("Log read.", Level.Ok);
            }));
        }
        void ShowLogs()
        {
            logList.BeginUpdate(); logList.Items.Clear();
            foreach (var r in ServerLogs.Filter(logRows, logShow.SelectedIndex == 0, logSearch.Text).Reverse())
            {
                var it = new ListViewItem(r.TimeUtc == null ? "" : Words.Stamp(r.TimeUtc.Value, TimeZoneInfo.Local, DateTime.UtcNow, true)) { UseItemStyleForSubItems = false, Tag = r };
                it.SubItems.Add(ServerLogs.LevelName(r.Level), Ui.Of(r.Level), Color.White, new Font(Font, FontStyle.Bold));
                it.SubItems.Add(r.What); it.SubItems.Add(r.User); it.SubItems.Add(r.Details);
                logList.Items.Add(it);
            }
            // (1.4.8) an empty list said nothing: no problems is good news
            if (logList.Items.Count == 0 && logRows.Count > 0)
                logList.Items.Add(new ListViewItem(new[] { "", "", logSearch.Text.Trim().Length > 0 ? "Nothing matches your search" : "No problems in these entries", "", logShow.SelectedIndex == 0 ? "Choose Show: Everything to see all " + logRows.Count + "." : "" }));
            logList.EndUpdate();
        }
        void RawLines()
        {
            if (logList.SelectedItems.Count == 0 || logList.SelectedItems[0].Tag == null || !Free()) return;
            var r = (LogRow)logList.SelectedItems[0].Tag;
            TextWindow(this, r.What, "The lines of the log behind this entry.", string.Join(Environment.NewLine, r.Raw), false);
        }
        void SaveLogs()
        {
            if (logRows.Count == 0) { Say("Load a log first.", Level.Notice); return; }
            using (var d = new SaveFileDialog { FileName = "askmymodel-" + logRowsSource.Replace(' ', '-').ToLowerInvariant() + "-log-" + DateTime.Now.ToString("yyyy-MM-dd-HHmm", CultureInfo.InvariantCulture) + ".csv", Filter = "CSV (*.csv)|*.csv" })
            {
                if (d.ShowDialog(this) != DialogResult.OK) return;
                var sb = new StringBuilder("Time,Level,What happened,User,Details,Lines\r\n");
                foreach (var r in ServerLogs.Filter(logRows, logShow.SelectedIndex == 0, logSearch.Text))
                    sb.Append(Usage.Cell(r.TimeUtc == null ? "" : TimeZoneInfo.ConvertTimeFromUtc(r.TimeUtc.Value, TimeZoneInfo.Local).ToString("yyyy-MM-dd HH:mm:ss", CultureInfo.InvariantCulture))).Append(',').Append(ServerLogs.LevelName(r.Level)).Append(',')
                      .Append(Usage.Cell(r.What)).Append(',').Append(Usage.Cell(r.User)).Append(',').Append(Usage.Cell(r.Details)).Append(',').Append(Usage.Cell(string.Join(" | ", r.Raw))).Append("\r\n");
                File.WriteAllText(d.FileName, sb.ToString(), new UTF8Encoding(true));
                Say("Saved " + d.FileName, Level.Ok);
            }
        }

        // ------------------------------------------------------------------------------------------------ users
        void Range(out DateTime from, out DateTime to)
        {
            var today = DateTime.UtcNow.Date;
            switch (period.SelectedIndex)
            {
                case 0: from = today; to = today; break;
                case 1: from = today.AddDays(-6); to = today; break;
                case 3: from = new DateTime(today.Year, today.Month, 1); to = today; break;
                case 4: from = new DateTime(today.Year, today.Month, 1).AddMonths(-1); to = new DateTime(today.Year, today.Month, 1).AddDays(-1); break;
                default: from = today.AddDays(-29); to = today; break;
            }
        }
        void LoadUsers()
        {
            if (!Free()) return;
            var l = Link(); if (l == null) return;
            DateTime from, to; Range(out from, out to);
            Busy(true, "Reading who used the AI...");
            Task.Run(() =>
            {
                List<UsageDay> days = null;
                var reply = l.AdminCall("GET", "/api/admin/usage?from=" + from.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + "&to=" + to.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), null, 30000);
                // (an error reply is an error; only "no such page" means a server before 2.2.29)
                if (reply.Item1 >= 400 && reply.Item1 != 404) throw new InvalidOperationException("The bridge refused (" + reply.Item1 + (MiniJson.Str(MiniJson.Parse(reply.Item2), "error") is string why ? ": " + why : "") + ").");
                var rows = reply.Item1 == 404 ? null : Usage.FromReply(reply.Item2, out days);
                days = days ?? new List<UsageDay>();
                if (rows != null) return Tuple.Create(rows, days, (string)null);
                // an older server: the last log lines only
                var log = ServerLogs.Bridge(MiniJson.List(MiniJson.Parse(l.AdminRequest("GET", "/api/admin/logs?lines=1000", null, 30000)), "lines").Select(x => x as string).Where(x => x != null));
                DateTime? since; rows = Usage.FromLog(log, out since);
                return Tuple.Create(rows, new List<UsageDay>(), "This server runs a release before 2.2.29, which keeps no usage history: these are only its last log lines" + (since != null ? ", since " + Words.Stamp(since.Value, TimeZoneInfo.Local, DateTime.UtcNow) : "") + " (sign-ins and questions asked). Install update 2.2.29 for the full history.");
            }).ContinueWith(t => UI(() =>
            {
                Busy(false, null);
                if (t.IsFaulted) { Say("Could not read the users: " + t.Exception.GetBaseException().Message, Level.Problem); return; }
                userRows = t.Result.Item1;
                var signed = health != null && health.SignedIn >= 0 ? "Signed in now: " + health.SignedIn + " (at the last Refresh).  " : "";
                usersInfo.Text = t.Result.Item3 ?? signed + period.Text + " (" + from.ToString("d MMM yyyy", CultureInfo.InvariantCulture) + " to " + to.ToString("d MMM yyyy", CultureInfo.InvariantCulture) + ", server days in UTC): "
                    + Words.Many(userRows.Count, "user") + ", " + Words.Many(userRows.Sum(r => r.Questions), "question") + ". Counts only: the server keeps no questions or answers.";
                usersInfo.ForeColor = t.Result.Item3 != null ? Ui.Amber : Ui.Grey;
                ShowUsers(t.Result.Item2); Say("Users read.", Level.Ok);
            }));
        }
        void ShowUsers(List<UsageDay> days)
        {
            userList.BeginUpdate(); userList.Items.Clear();
            foreach (var r in userRows)
            {
                var it = new ListViewItem(r.User) { UseItemStyleForSubItems = false };
                foreach (var v in new[] { r.SignIns, r.Questions, r.Answered, r.NotAnswered }) it.SubItems.Add(v.ToString(CultureInfo.InvariantCulture));
                it.SubItems.Add(r.Failed.ToString(CultureInfo.InvariantCulture), r.Failed > 0 ? Ui.Red : Ui.Ink, Color.White, Font);
                it.SubItems.Add(r.Average); it.SubItems.Add(r.Last == null ? "-" : Words.Stamp(r.Last.Value, TimeZoneInfo.Local, DateTime.UtcNow));
                userList.Items.Add(it);
            }
            userList.EndUpdate();
            dayBars.Set(days.OrderBy(x => x.Date, StringComparer.Ordinal).Select(x => { DateTime d; return Tuple.Create(DateTime.TryParse(x.Date, CultureInfo.InvariantCulture, DateTimeStyles.None, out d) ? d.ToString("d MMM", CultureInfo.InvariantCulture) : x.Date, x.Questions, x.Answered); }));
            dayList.BeginUpdate(); dayList.Items.Clear();
            foreach (var d in days.OrderByDescending(x => x.Date, StringComparer.Ordinal))
            {
                DateTime dt; var label = DateTime.TryParseExact(d.Date, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out dt) ? dt.ToString("ddd d MMM", CultureInfo.InvariantCulture) : d.Date;
                var it = new ListViewItem(label);
                foreach (var v in new[] { d.Users, d.Questions, d.Answered, d.NotAnswered, d.Failed }) it.SubItems.Add(v.ToString(CultureInfo.InvariantCulture));
                dayList.Items.Add(it);
            }
            dayList.EndUpdate();
        }
        void SaveUsers()
        {
            if (userRows.Count == 0) { Say("Load the users first.", Level.Notice); return; }
            using (var d = new SaveFileDialog { FileName = "askmymodel-users-" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".csv", Filter = "CSV (*.csv)|*.csv" })
                if (d.ShowDialog(this) == DialogResult.OK) { File.WriteAllText(d.FileName, Usage.Csv(userRows, TimeZoneInfo.Local), new UTF8Encoding(true)); Say("Saved " + d.FileName, Level.Ok); }
        }

        // ------------------------------------------------------------------------------------------------ history
        // (this server's own: the name alone could be one that was removed and given to another server)
        bool Its(HistoryEntry e) { var p = Current(); return p != null && e.Server == p.Name && e.Host == p.Host; }
        void LoadHistory()
        {
            bool intact; var all = ServerLink.ReadHistory(eng.P, out intact);
            histRows = histWhich.SelectedIndex == 0 && Current() != null ? all.Where(Its).ToList() : all;
            histInfo.Text = intact ? Words.Many(histRows.Count, "action") + ". Kept on this PC." : ServerLink.HistoryHeld ? "The history could not be read just now (another program holds its file). Open this page again in a moment." : "History changed outside the panel: a line was edited, added or removed.";
            histInfo.ForeColor = intact || ServerLink.HistoryHeld ? Ui.Grey : Ui.Red;
            histList.BeginUpdate(); histList.Items.Clear();
            foreach (var e in Enumerable.Reverse(histRows))
            {
                var it = new ListViewItem(Words.Stamp(e.TimeUtc, TimeZoneInfo.Local, DateTime.UtcNow, true)) { UseItemStyleForSubItems = false };
                it.SubItems.Add(e.WindowsUser); it.SubItems.Add(e.Server);
                it.SubItems.Add(History.ActionName(e.Action, e.Given) + (e.Given.Length > 0 && e.Action != "restart" ? " (" + e.Given + ")" : ""));
                it.SubItems.Add((e.Ok ? "Done" : e.Note.Contains(ServerRules.Lost.Substring(0, 30)) ? "No answer" : "Failed") + (e.Note.Length > 0 ? ": " + e.Note : ""), e.Ok ? Ui.Ink : Ui.Red, Color.White, Font);
                histList.Items.Add(it);
            }
            histList.EndUpdate();
        }
        void SaveHistory()
        {
            using (var d = new SaveFileDialog { FileName = "askmymodel-panel-history-" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".csv", Filter = "CSV (*.csv)|*.csv" })
                if (d.ShowDialog(this) == DialogResult.OK) { File.WriteAllText(d.FileName, History.Csv(histRows, TimeZoneInfo.Local), new UTF8Encoding(true)); Say("Saved " + d.FileName, Level.Ok); }
        }

        // ------------------------------------------------------------------------------------------------ report, details
        void SaveReport()
        {
            if (health == null) { Say("Refresh first: the report shows the server's last checked state.", Level.Notice); return; }
            using (var d = new SaveFileDialog { FileName = "askmymodel-server-health-" + Current().Name.Replace(' ', '-') + "-" + DateTime.Now.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + ".html", Filter = "Web page (*.html)|*.html" })
            {
                if (d.ShowDialog(this) != DialogResult.OK) return;
                bool intact;
                var acts = ServerLink.ReadHistory(eng.P, out intact).Where(Its).Reverse().Take(20);
                var problems = bridgeRows == null ? null : bridgeRows.Where(r => r.Level == Level.Problem).Reverse().Take(15);
                File.WriteAllText(d.FileName, ServerReport.Html(Current().Name, Current().Host, health, warns, problems, acts, snap.CheckedUtc, DateTime.UtcNow, TimeZoneInfo.Local), new UTF8Encoding(false));
                Say("Saved " + d.FileName, Level.Ok);
                try { Process.Start(new ProcessStartInfo(d.FileName) { UseShellExecute = true }); } catch { }
            }
        }
        // (1.1.31) the whole server and Ask My Model's own use as plain text, to paste in a chat or an e-mail
        void CopyUsage()
        {
            if (health == null) { Say("Refresh first: the text shows the server's last checked state.", Level.Notice); return; }
            try { Clipboard.SetText(AiUse.Text(Current().Name, health, snap.CheckedUtc, TimeZoneInfo.Local, DateTime.UtcNow)); Say("Usage summary copied. Values are from the last refresh.", Level.Ok); }
            catch (Exception e) { Say("Could not copy: " + e.Message, Level.Problem); }
        }
        void TechnicalDetails()
        {
            if (snap == null) { Say("Refresh first.", Level.Notice); return; }
            TextWindow(this, "Technical details", "Raw server output for support.", Masker.Mask("As read " + Words.Stamp(snap.CheckedUtc, TimeZoneInfo.Local, DateTime.UtcNow, true) + Environment.NewLine + Environment.NewLine + "askmymodel-admin status:" + Environment.NewLine + snap.StatusText.Replace("\r", "").Replace("\n", Environment.NewLine)
                + Environment.NewLine + Environment.NewLine + "/api/admin/status:" + Environment.NewLine + snap.Api), true);
        }

        // ------------------------------------------------------------------------------------------------ profiles
        void EditProfile(ServerProfile p)
        {
            if (!Free()) return;
            var isNew = p == null;
            var work = isNew ? new ServerProfile() : p.Copy();
            using (var f = new ServerSettingsForm(eng.P, work, isNew, list.Where(x => !ReferenceEquals(x, p)).Select(x => x.Name)))
            {
                if (f.Open(this) != DialogResult.OK) return;
                // (1.6.5) another server or account: what was read before is not theirs (a viewer saw an admin's links until the next Refresh)
                if (!isNew && (p.Name != work.Name || p.Host != work.Host || p.SshPort != work.SshPort || p.User != work.User)) { attention.Forget(p.Name); ServerLink.DeleteSnapshot(eng.P, p.Name); }
                if (isNew) list.Add(work); else list[list.IndexOf(p)] = work;
                selected = work.Name; SaveProfiles();
                Record(isNew ? "add-server" : "edit-server", work.Host, true, "");
                Reload();
            }
        }
        void RemoveProfile()
        {
            if (!Free()) return;
            var p = Current(); if (p == null) return;
            // (1.3.0) said plainly first: what goes, what stays, that it can't be undone here
            if (!Msg.ConfirmRemove(this, p.Name + " from this panel", "The panel forgets this server and deletes its sign-in key from this PC. The server itself keeps working and nobody else is affected. To connect again later you'd set it up again (Add server), and an admin would add your new key on the server.", false, "Remove server")) return;
            // (1.6.5) a viewer has no approval key: this list is their own, and it was asked just above
            if (!p.IsViewer && !Approve("Remove " + p.Name + " from this panel? Its key is deleted from this PC. The server keeps working; take the panel's access away there with " + ServerPlatform.AccessTool(p.Host == (Current() != null ? Current().Host : null) ? health : null, "remove") + ".", "remove-server", p.Host)) return;
            Record("remove-server", p.Host, true, "");
            list.Remove(p); attention.Forget(p.Name); ServerLink.DeleteSnapshot(eng.P, p.Name);
            selected = list.Count > 0 ? list[0].Name : ""; SaveProfiles(); Reload();
        }

        // ------------------------------------------------------------------------------------------------ small dialogs
        string Choose(string question, string[] options, string[] details, string verb)
        {
            using (var f = new Form { Text = "Ask My Model", ClientSize = new Size(520, 60), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, Font = Font })
            {
                var y = 60; var cards = new List<ChoiceCard>(); f.Controls.Add(new Label { Text = question, UseMnemonic = false, Font = Look.F(14f, true), ForeColor = Ui.Ink, Bounds = new Rectangle(17, 16, 486, 32) });
                for (var i = 0; i < options.Length; i++) { var c = new ChoiceCard { Title = options[i], Detail = details[i], Selected = i == 0, AccessibleName = options[i], AccessibleDescription = details[i] }; var h = (int)Math.Ceiling(c.Need(S(480)) / K); c.Bounds = new Rectangle(20, y, 480, h); y += h + 8; c.Chosen += (s, a) => { foreach (var o in cards) o.Selected = o == s; }; cards.Add(c); f.Controls.Add(c); }
                var ok = new Button { Text = verb, DialogResult = DialogResult.OK, Bounds = new Rectangle(330, y + 12, 80, 32) }; var no = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(420, y + 12, 80, 32) };
                f.ClientSize = new Size(520, y + 56); f.Controls.AddRange(new Control[] { ok, no }); f.AcceptButton = ok; f.CancelButton = no;
                return Ui.Fit(f).ShowDialog(this) == DialogResult.OK ? cards.First(c => c.Selected).Title : null;
            }
        }
        // (multiLine: a pasted text of several lines, such as an access request)
        string Ask(string title, string question, string value, bool multiLine = false)
        {
            var extra = multiLine ? 120 : 0;
            using (var f = new Form { Text = "Ask My Model - " + title, ClientSize = new Size(560, 150 + extra), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, Font = Font })
            {
                var lb = new Label { Text = question, AutoSize = false, Bounds = new Rectangle(14, 12, 532, 50) };
                var tb = new TextBox { Text = (value ?? "").Replace("\r\n", "\n").Replace("\n", Environment.NewLine), Bounds = new Rectangle(14, 68, 532, 26 + extra), Multiline = multiLine, ScrollBars = multiLine ? ScrollBars.Vertical : ScrollBars.None, AcceptsReturn = multiLine };
                var ok = new Button { Text = multiLine ? "Next" : "OK", DialogResult = DialogResult.OK, Bounds = new Rectangle(378, 108 + extra, 80, 30) };   // (Enter in a long text is a new line there, not this button)
                var no = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(466, 108 + extra, 80, 30) };
                f.Controls.AddRange(new Control[] { lb, tb, ok, no }); f.AcceptButton = ok; f.CancelButton = no;
                return Ui.Fit(f).ShowDialog(this) == DialogResult.OK ? tb.Text.Trim() : null;
            }
        }
        // the approval password (twice when it is chosen); null when cancelled
        // (1.2.1) the dialog grows with its text: a long question (a person's key fingerprints, an update's name) was cut
        // off at 100 px, hiding "Approval password:" and, for an admin request, the approval key the admin must compare
        string Password(string title, string question, bool twice, string verb = null)
        {
            question = Wording.Plain(question);
            // (1.6.0) the question itself is the heading; what it means stands under it, then the password
            const int w = 520; var big = Look.F(13f, true); var cutAt = title == "Approve" ? (question ?? "").IndexOf('?') : -1; string ask = cutAt > 0 && cutAt < 160 ? question.Substring(0, cutAt + 1).Trim() : title; question = cutAt > 0 && cutAt < 160 ? question.Substring(cutAt + 1).Trim() : question;
            Func<string, Font, int> high = (t, f0) => (int)Math.Ceiling(Look.WrapHeight(t, f0, S(w - 40)) / K); var askH = high(ask, big) + 4; var textH = Math.Max(20, high(question, Font) + 8);
            var y = 16 + askH + 6 + textH + 6;
            using (var f = new Form { Text = "Ask My Model", ClientSize = new Size(w, y + (twice ? 142 : 108)), StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog, MinimizeBox = false, MaximizeBox = false, Font = Font })
            {
                f.Controls.Add(new Label { Text = ask, UseMnemonic = false, Font = big, ForeColor = Ui.Ink, Bounds = new Rectangle(17, 16, w - 34, askH) });
                var lb = new Label { Text = question, AutoSize = false, UseMnemonic = false, ForeColor = Ui.Grey, Bounds = new Rectangle(17, 16 + askH + 6, w - 34, textH) };
                var a = new TextBox { UseSystemPasswordChar = true, Bounds = new Rectangle(20, y, w - 40, 30), AccessibleName = "Approval password" };
                var b = new TextBox { UseSystemPasswordChar = true, Bounds = new Rectangle(20, y + 38, w - 40, 30), Visible = twice, AccessibleName = "The password again" };
                var bl = new Label { Text = "Again:", AutoSize = true, Location = new Point(14, 0), Visible = false };
                var err = new Label { AutoSize = false, ForeColor = Ui.Red, Bounds = new Rectangle(17, y + (twice ? 72 : 34), w - 34, 22) };
                var ok = new Button { Text = verb ?? (twice ? "Save" : "Approve"), Bounds = new Rectangle(w - 184, y + (twice ? 102 : 66), 80, 30) };
                var no = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Bounds = new Rectangle(w - 100, y + (twice ? 102 : 66), 80, 30) };
                ok.Click += (s, e) =>
                {
                    var bad = twice ? ApprovalKey.CheckPassword(a.Text, b.Text) : a.Text.Length == 0 ? "Type the password." : null;
                    if (bad != null) { err.Text = bad; return; }
                    f.DialogResult = DialogResult.OK;
                };
                if (twice) b.TabIndex = 1;
                f.Controls.AddRange(new Control[] { lb, a, b, bl, err, ok, no }); f.AcceptButton = ok; f.CancelButton = no;
                return Ui.Fit(f).ShowDialog(this) == DialogResult.OK ? a.Text : null;
            }
        }
    }
}
