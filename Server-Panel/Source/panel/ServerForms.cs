// Ask My Model Server Panel - one server's settings (1.1.27): set up an Ask My Model server once (address, SSH port
// and account, the panel's key, the server's fingerprint). The Servers window itself is ServerWindow.cs (1.1.30).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace AskMyModel
{
    // One server's settings: name, address, SSH port and account, the bridge's port, the panel's key (made here; its
    // public half is installed on the server with panel-access.sh), and the server's fingerprint (pinned only when it
    // matches the one panel-access.sh printed). Saved only when the connection works.
    public sealed class ServerSettingsForm : Sheet
    {
        readonly Paths P; readonly ServerProfile S; readonly HashSet<string> others;
        readonly TextBox name = new TextBox(), host = new TextBox(), port = new TextBox(), bport = new TextBox(), pub = new TextBox(), fp = new TextBox();
        // (1.6.0) three steps instead of one page of words: which server, your key, the proof that it is the right server
        readonly Label note = new Label { AutoSize = false, UseMnemonic = false }; Part one, two, three; Field printed; Setting mine, asked, command; Pair own; LinkLabel more; Panel moreRow; Button request, first; readonly bool isNew; readonly TextBox myName = new TextBox(), office = new TextBox();
        readonly Drop access = new Drop();
        // (1.4.2) the kind of server: the first admin's command at the server and where the fingerprint comes from follow it
        readonly Drop kind = new Drop();
        void Steps()
        {
            if (three == null) return; one.Done = name.Text.Trim().Length > 0 && host.Text.Trim().Length > 0; two.Done = !string.IsNullOrEmpty(S.KeyEnc); three.Done = fp.Text.Trim().Length > 20 || fp.Text == "(confirmed)";
            mine.Say = !two.Done ? "Generated on this PC. The private key never leaves it." : First ? "Key generated. Copy the setup command." : "Key generated. Copy the access request and send it to an admin."; request.Enabled = two.Done;
        }
        // (1.7.2, owner: "I'm the new admin for that new server too, it's confusing") who you are here is asked first, and only the steps of that way are shown
        const int IsFirst = 0, IsAdded = 1, IsViewer = 2;
        public bool First { get { return access.SelectedIndex == IsFirst; } }
        void Way()
        {
            var on = access.SelectedIndex >= 0; two.Text = First ? "Authorize this PC" : "Authentication"; two.Invalidate();
            Shown_(two, on); Shown_(mine, on && (!First || !isNew)); Shown_(asked, on && !First); Shown_(own, First); Shown_(command, First); Shown_(three, on); Shown_(printed, on);
            command.Say = kind.SelectedIndex == 1 ? "Run this command on the server in PowerShell as administrator. It adds you as admin and returns the server fingerprint." : "Run this command on the server over SSH. It adds you as admin and returns the server fingerprint.";
            printed.Help = First ? "Starts with SHA256:. Shown when the setup command finishes." : "Starts with SHA256:. Provided by your admin.";
            Note("", false); Steps(); Arrange(true);
        }
        // one click: the key is made with it, when there is none yet
        string Command()
        {
            string why; if (string.IsNullOrEmpty(S.KeyEnc) && !MakeKey(null)) return null;
            var text = Access.FirstAdminCommand(kind.SelectedIndex == 1, pub.Text, ServerLink.LoadState(P).ApprovalPublic, myName.Text, office.Text, out why); Steps();
            if (text == null) Note(why, true); return text;
        }
        void CopyCommand()
        {
            var text = Command(); if (text == null) return;
            try { Clipboard.SetText(text); Note("Command copied. Run it on the server" + (kind.SelectedIndex == 1 ? " in PowerShell as administrator" : "") + ", then paste the fingerprint (SHA256:...) above and select Connect.", false); } catch (Exception e) { Note(e.Message, true); }
        }
        string Account() { return access.SelectedIndex == IsViewer ? ServerRules.ViewerAccount : ServerRules.PanelAccount; }
        // (1.2.0) the text a new person sends to an admin: their public keys (no secret), the role they ask for
        void CopyRequest()
        {
            if (string.IsNullOrEmpty(pub.Text)) { Note("Generate an access key first.", true); return; }
            var role = access.SelectedIndex == IsViewer ? "viewer" : "admin";
            var st = ServerLink.LoadState(P);
            if (role == "admin" && !st.HasApproval) { Note("The admin role requires an approval key. Set it up under Security > Approval key, then copy the request again.", true); return; }
            var text = Access.Request(new AccessRequest { Server = host.Text.Trim(), Name = Access.SuggestName(Environment.UserDomainName + "\\" + Environment.UserName), Role = role, PanelKey = pub.Text, ApprovalKey = role == "admin" ? st.ApprovalPublic : "-" });
            try { Clipboard.SetText(text); Note("Access request copied. Send it to an admin. They will ask you to confirm your key fingerprint: " + (ServerLink.Fingerprint(pub.Text) ?? "?") + ". After approval, paste the server fingerprint and select Connect.", false); }
            catch (Exception e) { Note(e.Message, true); }
        }

        public ServerSettingsForm(Paths p, ServerProfile s, bool isNew, IEnumerable<string> otherNames)
            : base(isNew ? "Add a server" : s.Name + ": settings", isNew ? "Connect this panel to an Ask My Model server." : "Connection and authentication for this server.", 580)
        {
            P = p; S = s; this.isNew = isNew; others = new HashSet<string>(otherNames); Func<int, int> z = Dpi.S;
            name.Text = s.Name; host.Text = s.Host; port.Text = s.SshPort.ToString(CultureInfo.InvariantCulture); bport.Text = s.BridgePort.ToString(CultureInfo.InvariantCulture); pub.ReadOnly = true; pub.Text = s.PublicKey; fp.Text = string.IsNullOrEmpty(s.HostKeyLine) ? "" : "(confirmed)";
            kind.Width = access.Width = z(300); access.Nothing = "Choose..."; kind.ItemHeight = access.ItemHeight = z(26); kind.Items.AddRange(new object[] { "Linux server", "Windows server" }); kind.SelectedIndex = s.IsWindows ? 1 : 0;
            // (1.2.0) admin (full control) or viewer (only looks): the server's account for each, decided by the server
            // (nothing is chosen for a new server: the two ways differ, and a guess leads half of them the wrong way)
            access.Items.AddRange(new object[] { "First admin (new server)", "Admin (request access)", "Viewer, read-only (request access)" }); access.SelectedIndex = isNew ? -1 : s.IsViewer ? IsViewer : IsAdded;
            Add(new Setting("Your role", "", access, "Select First admin if no one manages this server yet, or if all admins have lost access. You need administrator rights on the server itself. For the other roles, an existing admin approves your request.")); one = Add(new Part("Server details", 1)); Add(new Pair(new Field("Name", name, "Display name in this panel."), new Field("Address", host, "Host name or IP address."), 0.42));
            Add(new Setting("Server type", "", kind));
            var ports = Add(new Setting("SSH port", "Default: 22", port)); var inner = Add(new Setting("AI service port", "Default: 3220", bport)); foreach (var t in new[] { port, bport }) { t.Width = z(80); t.TextAlign = HorizontalAlignment.Right; }
            more = new LinkLabel { Text = "Advanced settings", AutoSize = true, Font = Font }; moreRow = Line(more); Action<bool> open = on => { Shown_(ports, on); Shown_(inner, on); Shown_(moreRow, !on); }; open(s.SshPort != 22 || s.BridgePort != 3220); more.LinkClicked += (o, a) => { open(true); Arrange(true); };
            two = Add(new Part("Authentication", 2)); Button make = Do(string.IsNullOrEmpty(s.KeyEnc) ? "Generate key" : "New key...", null); make.Click += (o, a) => { MakeKey(make); Steps(); };
            mine = Add(new Setting("Access key", "Generated on this PC. The private key never leaves it.", make, "Used to sign in to the server. Only the public key is shared. The private key is encrypted for your Windows account and stays on this PC."));
            request = Do("Copy", CopyRequest); asked = Add(new Setting("Access request", "Send this request to an admin for approval. It contains no secrets.", request, "Contains your name, the requested role, and your public keys. The admin adds it under People > Admins and viewers > Add a person."));
            myName.Text = Access.SuggestName(Environment.UserDomainName + "\\" + Environment.UserName); own = Add(new Pair(new Field("Admin name", myName, "Lowercase letters and digits."), new Field("Allowed IP address (optional)", office, "Only this address can connect.", "The public IP address of your office, for example 203.0.113.10. If you leave this blank, the panel can connect from any address. The access key is always required."), 0.5));
            first = Do("Copy command", CopyCommand); command = Add(new Setting("Setup command", "", first, "Ask My Model must already be installed on the server. The command contains only your public key."));
            three = Add(new Part("Verify the server", 3)); printed = Add(new Field("Server fingerprint", fp, "", "Confirms the identity of the server. On the server, panel-access.sh (Linux) or panel-access.ps1 (Windows) displays it."));
            note.Font = Look.F(9f); note.Height = 0; Add(note); Shown_(note, false);
            var test = Do(isNew ? "Connect" : "Save", null, true); test.Click += (o, a) => CheckAndSave(test); AcceptButton = test; Buttons("", test, Close_("Cancel"));
            foreach (var t in new[] { name, host, fp }) t.TextChanged += (o, a) => Steps(); access.SelectedIndexChanged += (o, a) => Way(); kind.SelectedIndexChanged += (o, a) => Way(); Way();
        }
        bool Read(out string problem)
        {
            int sp, bp;
            string h0 = S.Host, u0 = S.User; int sp0 = S.SshPort, bp0 = S.BridgePort;
            S.Name = name.Text.Trim(); S.Host = host.Text.Trim(); S.User = Account(); S.Platform = kind.SelectedIndex == 1 ? "windows" : "linux";
            S.SshPort = int.TryParse(port.Text.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out sp) ? sp : -1;
            S.BridgePort = int.TryParse(bport.Text.Trim(), NumberStyles.None, CultureInfo.InvariantCulture, out bp) ? bp : -1;
            // (1.4.7) another server or account: the key kept for the one before is never sent to it
            if (S.Host != h0 || S.User != u0 || S.SshPort != sp0 || S.BridgePort != bp0) S.AdminKeyEnc = "";
            problem = ServerRules.CheckProfile(S) ?? (others.Contains(S.Name) ? "Another server already has that name." : null);
            return problem == null;
        }
        bool MakeKey(Button b)
        {
            if (!string.IsNullOrEmpty(S.KeyEnc) && !Msg.Confirm(this, "Ask My Model", "Replace the access key? The current key stops working on this PC. The new key must be added on the server with panel-access.sh (Linux) or panel-access.ps1 (Windows).", "Replace", "Cancel", false)) return false;
            try { pub.Text = ServerLink.MakeKey(P, S); if (b != null) b.Text = "New key..."; Note(First ? "Key generated. Copy the setup command." : "Key generated. Copy the access request and send it to an admin.", false); return true; }
            catch (Exception e) { Note(e.Message, true); return false; }
        }
        void CheckAndSave(Button b)
        {
            string problem; if (access.SelectedIndex < 0) { Note("Select your role first.", true); return; }
            if (!Read(out problem)) { Note(problem, true); return; }
            if (string.IsNullOrEmpty(S.KeyEnc)) { Note(First ? "Run the setup command on the server first (step 2)." : "Generate an access key first (step 2).", true); return; } var alone = First;
            b.Enabled = false; Look.Busy(b, true); note.ForeColor = Ui.Grey; Note("", false); Tell("Checking the fingerprint and the connection...");
            var given = fp.Text.Trim();
            Task.Run(() =>
            {
                // (1.6.5) a new address or port: the server must still show the very key that was confirmed before (a dead end until now: it always said to try again)
                if (given == "(confirmed)" && !string.IsNullOrEmpty(S.HostKeyLine) && ServerRules.HostKeyLineFor(S, S.HostKeyLine) == null)
                { var old = S.HostKeyLine.Trim().Split(' '); given = old.Length < 3 ? "" : ServerLink.Fingerprint(old[1] + " " + old[2]) ?? ""; }
                if (given != "(confirmed)" || string.IsNullOrEmpty(S.HostKeyLine))
                {
                    string why;
                    if (!ServerLink.Pin(S, given, out why)) return why;
                }
                using (var l = new ServerLink(P, S))
                {
                    var r = l.Act("status", null, null, 30000);
                    if (r.Item1 != 0 && (r.Item2 ?? "").IndexOf("Permission denied", StringComparison.OrdinalIgnoreCase) < 0)
                        return "The server's state could not be read: " + (r.Item1 == -1 ? "it did not answer in time" : Masker.Mask(ServerRules.SshProblem(r.Item2) ?? "the connection ended with " + r.Item1)) + ". Try again.";
                    if (r.Item1 != 0) return "The fingerprint matches, but the server refused this panel's key (" + r.Item1 + "): " + (alone ? "run the setup command on the server first (step 2). " : "an admin must add you in People first (send them your access request), as " + (S.IsViewer ? "a viewer" : "an admin") + ". ") + Masker.Mask(r.Item2);
                }
                return null;
            }).ContinueWith(t => { if (IsDisposed || !IsHandleCreated) return; BeginInvoke((Action)(() =>
            {
                b.Enabled = true; Look.Busy(b, false); Tell("");
                var err = t.IsFaulted ? t.Exception.GetBaseException().Message : t.Result;
                if (err != null) { Note(err, true); return; }
                DialogResult = DialogResult.OK; Close();
            })); });
        }
        void Note(string text, bool bad) { note.Text = text; note.ForeColor = bad ? Ui.Red : Ui.Green; note.Height = Look.WrapHeight(text, note.Font, Room - Dpi.S(6)) + Dpi.S(10); Shown_(note, text.Length > 0); Arrange(true); }
    }
}
