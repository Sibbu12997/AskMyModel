// Ask My Model Control Panel - the window.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace AskMyModel
{
    public sealed class MainForm : Form
    {
        readonly Engine eng;
        readonly Label status = new Label(), sub = new Label(), visualInfo = new Label();
        readonly Label[] icons = new Label[Engine.StepNames.Length], details = new Label[Engine.StepNames.Length];
        readonly TextBox address = new TextBox();
        readonly Button bStart = new Button(), bStop = new Button(), bCheck = new Button(), bLogs = new Button(), bHelp = new Button(),
            bCopy = new Button(), bPrepare = new Button(), bOpenStamped = new Button(), bImportHelp = new Button(), bModel = new Button(), bAbout = new Button();
        readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 10000 };
        CancellationTokenSource cts;
        string banner;   // a temporary banner text (model download)
        bool busy;
        int tick;

        static readonly Color Green = Color.FromArgb(16, 124, 16), Red = Color.FromArgb(196, 43, 28), Amber = Color.FromArgb(157, 93, 0), Grey = Color.FromArgb(96, 96, 96), Blue = Color.FromArgb(76, 63, 214);

        public MainForm(Engine engine)
        {
            eng = engine;
            Text = "Ask My Model Control Panel";
            Font = new Font("Segoe UI", 9.5f);
            AutoScaleMode = AutoScaleMode.Font;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(780, 748);
            MinimumSize = new Size(720, 788);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            BackColor = Color.White;

            var root = new TableLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(18, 14, 18, 12), ColumnCount = 1, RowCount = 7 };
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));   // long messages wrap or end in "..." instead of widening the window
            Controls.Add(root);

            var title = new Label { Text = "       Ask My Model", Image = Logo(), ImageAlign = ContentAlignment.MiddleLeft, TextAlign = ContentAlignment.MiddleLeft, Font = new Font("Segoe UI Semibold", 16f), AutoSize = true, MinimumSize = new Size(0, 36), ForeColor = Color.FromArgb(36, 26, 102), Margin = new Padding(0, 0, 0, 2) };
            sub.Text = "PC edition " + eng.InstalledVersion() + "  ·  service " + Approved.PcServiceVersion.Replace("-service", "") + "  ·  runs on this PC";
            sub.ForeColor = Grey; sub.AutoSize = true; sub.Margin = new Padding(2, 0, 0, 8);
            root.Controls.Add(title); root.Controls.Add(sub);

            status.Font = new Font("Segoe UI Semibold", 12.5f); status.AutoSize = false; status.Height = 52; status.Dock = DockStyle.Top;
            status.TextAlign = ContentAlignment.MiddleLeft; status.AutoEllipsis = true; status.Padding = new Padding(12, 0, 8, 0); status.Margin = new Padding(0, 0, 0, 10);
            root.Controls.Add(status);

            var steps = new TableLayoutPanel { ColumnCount = 2, RowCount = Engine.StepNames.Length, Dock = DockStyle.Top, AutoSize = true, Margin = new Padding(0, 0, 0, 8) };
            steps.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 34)); steps.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            for (int i = 0; i < Engine.StepNames.Length; i++)
            {
                icons[i] = new Label { Text = "○", Font = new Font("Segoe UI Symbol", 12f), ForeColor = Grey, AutoSize = true, Margin = new Padding(4, 3, 0, 0) };
                var box = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, Margin = new Padding(0, 2, 0, 2), Dock = DockStyle.Fill };
                box.Controls.Add(new Label { Text = (i + 1) + ". " + Engine.StepNames[i], AutoSize = true, Margin = new Padding(0) });
                details[i] = new Label { Text = "", ForeColor = Grey, AutoSize = true, MaximumSize = new Size(680, 0), Margin = new Padding(0, 0, 0, 2) };
                box.Controls.Add(details[i]);
                steps.Controls.Add(icons[i], 0, i); steps.Controls.Add(box, 1, i);
            }
            root.Controls.Add(steps);

            var addrRow = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Top, WrapContents = false, Margin = new Padding(0, 4, 0, 4) };
            addrRow.Controls.Add(new Label { Text = "Public address:", AutoSize = true, Margin = new Padding(0, 7, 6, 0) });
            address.ReadOnly = true; address.Width = 360; address.BackColor = Color.FromArgb(245, 245, 245); address.Margin = new Padding(0, 3, 6, 0);
            addrRow.Controls.Add(address);
            Btn(bCopy, "Copy", 70); bCopy.Click += (s, e) => { if (address.Text.Length > 0) Clipboard.SetText(address.Text); };
            addrRow.Controls.Add(bCopy);
            Btn(bModel, "Download AI model", 150); bModel.Visible = false; bModel.Click += (s, e) => DownloadModel();
            addrRow.Controls.Add(bModel);
            root.Controls.Add(addrRow);

            var vis = new GroupBox { Text = "Power BI visual", Dock = DockStyle.Top, Height = 104, Margin = new Padding(0, 6, 0, 8), Padding = new Padding(10, 6, 10, 6) };
            var vflow = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false };
            visualInfo.AutoSize = true; visualInfo.MaximumSize = new Size(680, 0); visualInfo.Margin = new Padding(0, 2, 0, 6);
            vflow.Controls.Add(visualInfo);
            var vbtn = new FlowLayoutPanel { AutoSize = true, WrapContents = false, Margin = new Padding(0) };
            Btn(bPrepare, "Prepare visual", 130); bPrepare.Click += (s, e) => PrepareVisual();
            Btn(bOpenStamped, "Open folder", 110); bOpenStamped.Click += (s, e) => OpenStamped(null);
            Btn(bImportHelp, "Import steps", 120); bImportHelp.Click += (s, e) => ShowImportSteps(null);
            var bTyped = new Button(); Btn(bTyped, "Visual with typed address", 190);
            bTyped.Click += (s, e) => { try { Process.Start("explorer.exe", "\"" + eng.P.AddressDir + "\""); } catch { } };
            vbtn.Controls.AddRange(new Control[] { bPrepare, bOpenStamped, bImportHelp, bTyped });
            vflow.Controls.Add(vbtn);
            vis.Controls.Add(vflow);
            root.Controls.Add(vis);

            var bar = new FlowLayoutPanel { AutoSize = true, Dock = DockStyle.Bottom, WrapContents = false, Margin = new Padding(0, 6, 0, 0) };
            Btn(bStart, "Start", 100); Btn(bStop, "Stop", 100); Btn(bCheck, "Check status", 120); Btn(bLogs, "Logs", 110); Btn(bHelp, "Help", 80); Btn(bAbout, "About", 80);
            bStart.Font = new Font(Font, FontStyle.Bold); bStart.FlatStyle = FlatStyle.Flat; bStart.FlatAppearance.BorderSize = 0; bStart.EnabledChanged += (s, e) => bStart.BackColor = bStart.Enabled ? Blue : Color.FromArgb(226, 232, 240); bStart.BackColor = Blue; bStart.ForeColor = Color.White;
            bStart.Click += (s, e) => StartAll(); bStop.Click += (s, e) => StopAll(); bCheck.Click += (s, e) => CheckStatus();
            bLogs.Click += (s, e) => new LogForm(eng.P, eng.TunnelLogFile).Show(this); bHelp.Click += (s, e) => OpenDoc("PC-Guide.html");
            bAbout.Click += (s, e) => new AboutForm(eng, !busy && eng.State != Overall.Starting && eng.State != Overall.Stopping).ShowDialog(this);
            bar.Controls.AddRange(new Control[] { bStart, bStop, bCheck, bLogs, bHelp, bAbout });
            root.Controls.Add(bar);

            eng.Step += info => UI(() => ShowStep(info));
            eng.Changed += () => UI(Refresh2);
            timer.Tick += (s, e) => Periodic();
            timer.Start();
            Shown += (s, e) => Adopt();
            FormClosing += OnClosing;
            Refresh2();
        }

        static Image Logo() { try { using (var i = new Icon(Icon.ExtractAssociatedIcon(Application.ExecutablePath), 32, 32)) return i.ToBitmap(); } catch { return null; } }

        static void Btn(Button b, string text, int w) { b.Text = text; b.Width = w; b.Height = 32; b.Margin = new Padding(0, 0, 8, 0); b.FlatStyle = FlatStyle.System; }

        void UI(Action a) { if (IsDisposed) return; if (InvokeRequired) BeginInvoke(a); else a(); }

        // a background step that threw: shown as a message, never as a crash
        bool Faulted(Task t, string what)
        {
            if (!t.IsFaulted) return false;
            var msg = Masker.Mask(t.Exception.GetBaseException().Message);
            Log.Write(what + " failed: " + msg);
            MessageBox.Show(this, what + " did not complete: " + msg, "Ask My Model", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return true;
        }

        void ShowStep(StepInfo i)
        {
            var ic = icons[i.Index];
            switch (i.State)
            {
                case StepState.Ok: ic.Text = "✔"; ic.ForeColor = Green; break;
                case StepState.Failed: ic.Text = "✖"; ic.ForeColor = Red; break;
                case StepState.Running: ic.Text = "◔"; ic.ForeColor = Blue; break;
                default: ic.Text = "○"; ic.ForeColor = Grey; break;
            }
            details[i.Index].Text = i.Detail ?? "";
            details[i.Index].ForeColor = i.State == StepState.Failed ? Red : Grey;
            if (i.Index == 1) bModel.Visible = i.State == StepState.Failed && (i.Detail ?? "").Contains("Download AI model");
        }

        void Refresh2()
        {
            var s = eng.State;
            status.Text = banner != null ? "●  " + banner
                : s == Overall.Ready ? "●  Running"
                : s == Overall.Failed && icons.Any(l => l.Text == "✖") ? "●  Start failed. See the step marked in red."
                : "●  " + eng.StateText;
            status.ForeColor = Color.White;
            status.BackColor = banner != null ? Blue : s == Overall.Ready ? Green : s == Overall.Failed || s == Overall.Error ? Red : s == Overall.Stopped ? Grey : Blue;
            address.Text = s == Overall.Ready || s == Overall.Error ? (eng.PublicUrl ?? "") : "";
            bStart.Enabled = !busy && s != Overall.Ready && s != Overall.Starting && s != Overall.Stopping;
            bStop.Enabled = !busy || s == Overall.Starting;
            bPrepare.Enabled = !busy && s == Overall.Ready;
            var lastUrl = Engine.LastStampUrl(eng.P.StampedDir); var lastVer = Engine.LastStampVersion(eng.P.StampedDir);
            if (lastUrl == null) { visualInfo.Text = "No visual prepared. Start the service, then select Prepare visual."; visualInfo.ForeColor = Grey; }
            else if (s == Overall.Ready && lastUrl != eng.PublicUrl)
            { visualInfo.Text = "The address changed: the last visual (" + lastVer + ") was made for " + lastUrl + ". Select Prepare visual and import the new file into your reports."; visualInfo.ForeColor = Amber; }
            else { visualInfo.Text = "Last prepared: " + lastVer + " for " + lastUrl + (s == Overall.Ready ? "  ✔ matches the current address" : ""); visualInfo.ForeColor = s == Overall.Ready ? Green : Grey; }
        }

        void Adopt()
        {
            // parts left running when the panel was closed with "keep running": Ready only after a full check
            if (eng.Bridge == null || eng.Tunnel == null || eng.PublicUrl == null) return;
            busy = true; Refresh2();
            Task.Run(() => eng.Adopt()).ContinueWith(t => UI(() =>
            {
                busy = false;
                var ok = !t.IsFaulted && t.Result;
                for (int i = 0; i < Engine.StepNames.Length; i++)
                    ShowStep(new StepInfo { Index = i, State = ok ? StepState.Ok : StepState.Waiting, Detail = ok ? (i == 4 ? eng.PublicUrl : "Running") : "" });
                Refresh2();
            }));
        }

        void StartAll()
        {
            busy = true; cts = new CancellationTokenSource(); Refresh2();
            var token = cts.Token;
            Task.Run(() => eng.StartAll(token, null)).ContinueWith(t => UI(() =>
            {
                busy = false; Refresh2();
                if (Faulted(t, "Start")) return;
                if (eng.State == Overall.Ready)
                {
                    var last = Engine.LastStampUrl(eng.P.StampedDir);
                    if (last != eng.PublicUrl && MessageBox.Show(this, "Ask My Model is ready at\r\n" + eng.PublicUrl + "\r\n\r\nThe Power BI visual must be prepared for this new address and imported into your reports. Prepare it now?",
                        "Ask My Model", MessageBoxButtons.YesNo, MessageBoxIcon.Information) == DialogResult.Yes) PrepareVisual();
                }
            }));
        }

        void StopAll()
        {
            if (cts != null) cts.Cancel();
            busy = true; Refresh2();
            Task.Run(() => eng.StopAll()).ContinueWith(t => UI(() => { busy = false; address.Text = ""; Refresh2(); Faulted(t, "Stop"); }));
        }

        void Periodic()
        {
            if (busy || (eng.State != Overall.Ready && eng.State != Overall.Error)) return;
            tick++;
            var remote = tick % 6 == 0;   // the public address every minute; this PC's parts every 10 seconds
            Task.Run(() => { try { eng.QuickCheck(remote); } catch (Exception x) { Log.Write("check failed: " + x.Message); } });
        }

        void DownloadModel()
        {
            var msg = "Ask My Model uses two AI models, downloaded by Ollama from its library:\r\n\r\n  qwen3:4b-instruct (2.5 GB), reads the questions\r\n  nomic-embed-text (0.3 GB), finds the figures a question means\r\n\r\nBoth are licensed under the Apache License 2.0, which allows business use. The licence text is in the licenses folder.\r\n\r\nDownload the models?";
            if (MessageBox.Show(this, msg, "Download AI models", MessageBoxButtons.YesNo, MessageBoxIcon.Information, MessageBoxDefaultButton.Button1) != DialogResult.Yes) return;
            busy = true; bModel.Enabled = false; Refresh2(); cts = new CancellationTokenSource(); var token = cts.Token;
            banner = "Downloading the AI models (2.8 GB)";
            ShowStep(new StepInfo { Index = 1, State = StepState.Running, Detail = "Starting the download..." });
            Task.Run(() => eng.DownloadModel(p => UI(() => ShowStep(new StepInfo { Index = 1, State = StepState.Running, Detail = p })), token)).ContinueWith(t => UI(() =>
            {
                busy = false; bModel.Enabled = true; banner = null; Refresh2();
                if (t.IsFaulted) ShowStep(new StepInfo { Index = 1, State = StepState.Failed, Detail = "The download did not finish. Select Download AI model to try again." });
                if (Faulted(t, "The model download")) return;
                if (t.Result == null) { ShowStep(new StepInfo { Index = 1, State = StepState.Ok, Detail = "Downloaded and checked. Select Start." }); bModel.Visible = false; }
                else
                {
                    // the button comes back so the download can be tried again
                    ShowStep(new StepInfo { Index = 1, State = StepState.Failed, Detail = t.Result + (t.Result.Contains("Download AI model") ? "" : " Select Download AI model to try again.") });
                    MessageBox.Show(this, t.Result, "AI model", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }));
        }

        void PrepareVisual()
        {
            busy = true; Refresh2(); visualInfo.Text = "Preparing the visual..."; visualInfo.ForeColor = Blue;
            Task.Run(() => eng.PrepareVisual()).ContinueWith(t => UI(() =>
            {
                busy = false; Refresh2();
                if (Faulted(t, "Prepare visual")) return;
                var r = t.Result;
                if (r.Error != null) { MessageBox.Show(this, r.Error, "Prepare visual", MessageBoxButtons.OK, MessageBoxIcon.Warning); return; }
                ShowImportSteps(r);
            }));
        }

        void ShowImportSteps(Engine.StampResult r)
        {
            var file = r != null ? r.File : Directory.Exists(eng.P.StampedDir) ? new DirectoryInfo(eng.P.StampedDir).GetFiles("*.pbiviz").OrderByDescending(f => f.LastWriteTimeUtc).Select(f => f.FullName).FirstOrDefault() : null;
            var sb = new StringBuilder();
            if (r != null) sb.AppendLine("Visual " + r.Version + " is ready for " + r.Url + ".\r\n");
            sb.AppendLine("File: " + (file != null ? Path.GetFileName(file) : "(none yet: select Prepare visual)") + "\r\n");
            sb.AppendLine("Import it into each report that uses Ask My Model:");
            sb.AppendLine("  1. Open the report in Power BI Desktop.");
            sb.AppendLine("  2. In the Visualizations pane, click the three dots (…) > Import a visual from a file.");
            sb.AppendLine("  3. Choose the file above (Open folder shows it). Power BI replaces the older Ask My Model visual in that report.");
            sb.AppendLine("  4. Save the report. If people use it in the Power BI Service, publish it again.\r\n");
            sb.AppendLine("The address changes each time the service starts. To avoid a new import, use the visual with typed address: paste the new address in Format > Connection.");
            using (var f = new Form { Text = "Import the visual into Power BI", ClientSize = new Size(620, 330), StartPosition = FormStartPosition.CenterParent, Font = Font, BackColor = Color.White, Padding = new Padding(14, 12, 14, 0), FormBorderStyle = FormBorderStyle.FixedDialog, MaximizeBox = false, MinimizeBox = false })
            {
                var tb = new TextBox { Multiline = true, ReadOnly = true, Text = sb.ToString(), Dock = DockStyle.Top, Height = 270, BorderStyle = BorderStyle.None, BackColor = Color.White, Margin = new Padding(12) };
                var flow = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(8) };
                var ok = new Button { Text = "Close", Width = 90, Height = 30, DialogResult = DialogResult.OK };
                var open = new Button { Text = "Open folder", Width = 110, Height = 30, Enabled = file != null };
                open.Click += (s, e) => OpenStamped(file);
                flow.Controls.Add(ok); flow.Controls.Add(open);
                f.Controls.Add(tb); f.Controls.Add(flow); f.AcceptButton = ok;
                tb.TabStop = false; f.Shown += (s, e) => { tb.SelectionLength = 0; ok.Focus(); };   // open with nothing selected
                f.ShowDialog(this);
            }
        }

        void OpenStamped(string file)
        {
            try
            {
                Directory.CreateDirectory(eng.P.StampedDir);
                if (file != null && File.Exists(file)) Process.Start("explorer.exe", "/select,\"" + file + "\"");
                else Process.Start("explorer.exe", "\"" + eng.P.StampedDir + "\"");
            }
            catch { }
        }

        void OpenDoc(string name)
        {
            var f = Path.Combine(eng.P.Docs, name);
            try { Process.Start(new ProcessStartInfo(f) { UseShellExecute = true }); } catch { MessageBox.Show(this, "The guide is in " + f, "Help"); }
        }

        void CheckStatus()
        {
            bCheck.Enabled = false; var old = bCheck.Text; bCheck.Text = "Checking...";
            Task.Run(() => StatusReport.Build(eng)).ContinueWith(t => UI(() =>
            {
                bCheck.Enabled = true; bCheck.Text = old; Refresh2();
                if (Faulted(t, "Check status")) return;
                StatusReport.Show(this, t.Result);
            }));
        }

        void OnClosing(object sender, FormClosingEventArgs e)
        {
            var running = busy || eng.State == Overall.Starting || eng.BridgeHost != null || (eng.Bridge != null && eng.Bridge.Alive) || (eng.Tunnel != null && eng.Tunnel.Alive);
            if (!running) return;
            var a = MessageBox.Show(this, "Ask My Model is running.\r\n\r\nYes: stop the service and close\r\nNo: keep the service running and close this window\r\nCancel: return",
                "Close Ask My Model", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (a == DialogResult.Cancel) { e.Cancel = true; return; }
            if (a == DialogResult.Yes) { if (cts != null) cts.Cancel(); Cursor = Cursors.WaitCursor; eng.StopAll(); }
        }
    }
}
