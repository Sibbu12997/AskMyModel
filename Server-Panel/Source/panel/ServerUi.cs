// Ask My Model Server Panel - one look for every message (1.3.0): a success, a notice, a warning or a problem, each with a
// short title, what happened in plain words, what to do next, and the server's own text folded away under "Technical
// details" (for IT). Confirmations say what will happen and whether it can be undone, before anything is removed or
// changed. And the server's output made readable: progress bars, installer lines and codes are left out of what a
// person reads (kept, as they were, in the technical details).
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    public enum MsgKind { Success, Info, Warning, Problem }

    // (1.6.0) an action said as something that can be done ("Restart") and as something that is done ("The AI service was restarted")
    public static class Finished
    {
        public static string Verb(string action, string given)
        {
            switch (action)
            {
                case "restart": return "Restart"; case "rollback": return "Roll back"; case "backup": return "Back up"; case "signout-all": case "signout-user": return "Sign out"; case "set-model": case "use-fixed-address": case "use-temporary-address": case "use-web-address": return "Switch";
                case "use-tunnel-address": return "Use it"; case "upgrade-node": case "upgrade-ollama": return "Upgrade"; case "ai-settings": case "ai-profile-edit": return "Change"; case "receive-definition": return "Update"; case "remove-model": case "ai-key": case "remove-server": return "Remove";
                case "model-download": return "Download"; case "ai-profile-add": return "Save"; case "ai-profile-delete": return "Delete"; case "ai-profile-use": return "Use it"; case "ai-engine": return given == "local" ? "Use the local AI" : "Use the cloud AI"; case "update": return "Install"; default: return "Approve";
            }
        }
        public static string Running(string title, string action, string given, string server)
        {
            switch (action)
            {
                case "restart": return given == "bridge" ? "Restarting the AI service" : given == "ollama" ? "Restarting the AI engine" : "Restarting the internet link"; case "backup": return "Making a backup"; case "rollback": return "Rolling back to the previous version"; case "upgrade-node": return "Upgrading Node.js"; case "upgrade-ollama": return "Upgrading the AI engine";
                case "ai-settings": return "Saving the setting"; case "use-tunnel-address": case "use-fixed-address": case "use-temporary-address": case "use-web-address": return "Checking and switching the address"; default: return title + " on " + server;
            }
        }
        public static string Words(string title, string action, string given)
        {
            switch (action)
            {
                case "restart": return given == "bridge" ? "The AI service was restarted" : given == "ollama" ? "The AI engine was restarted" : "The internet link was restarted";
                case "backup": return "The backup is made"; case "rollback": return "The previous version was restored"; case "upgrade-node": return "Node.js is up to date"; case "upgrade-ollama": return "The AI engine is up to date"; case "ai-settings": return "The setting is saved and in use";
                case "use-tunnel-address": return "The new address is in use"; case "use-fixed-address": return "The fixed address is in use"; case "use-temporary-address": return "The temporary address is in use"; case "use-web-address": return "Your own domain is in use"; default: return title + ": done";
            }
        }
    }

    public static class Msg
    {
        static Color Accent(MsgKind k) { return k == MsgKind.Success ? Ui.Green : k == MsgKind.Problem ? Ui.Red : k == MsgKind.Warning ? Ui.Amber : Ui.Blue; }
        static string Glyph(MsgKind k) { return k == MsgKind.Success ? Ico.Ok : k == MsgKind.Problem ? Ico.Error : k == MsgKind.Warning ? Ico.Warn : Ico.Info; }

        public static string Friendly(string raw) { return Readable.Friendly(raw); }

        // ---------------------------------------------------------------- the window
        sealed class Box : Form
        {
            public string Choice;
            public Box(MsgKind kind, string title, string body, string details, string[] buttons, string primary, bool danger)
            {
                Text = "Ask My Model"; FormBorderStyle = FormBorderStyle.FixedDialog; MinimizeBox = false; MaximizeBox = false; ShowInTaskbar = false; ShowIcon = false; AccessibleName = title;
                StartPosition = FormStartPosition.CenterParent; BackColor = Look.Page; Font = Look.F(9.75f); AutoScaleMode = AutoScaleMode.None; Hands.Ready(); Shade.Behind(this); Shade.Rise(this); Ui.Bare(this);
                var W = S(520); var inner = W - S(80) - S(46); var big = Look.F(13f, true);
                var badge = Ui.Badge(Glyph(kind), Accent(kind), 40); badge.Location = R(24, 20, 0, 0).Location;
                var head = new Label { UseMnemonic = false, Text = title, Font = big, ForeColor = Ui.Ink, Bounds = new Rectangle(S(77), S(26), inner + S(6), Look.WrapHeight(title, big, inner + S(4)) + S(4)) };
                var text = new Label { UseMnemonic = false, Text = body ?? "", ForeColor = Ui.Grey, Bounds = new Rectangle(S(77), head.Bottom + S(8), inner + S(6), string.IsNullOrEmpty(body) ? 0 : Look.WrapHeight(body, Font, inner) + S(4)) };
                Controls.AddRange(new Control[] { badge, head, text });
                var y = Math.Max(text.Bottom, badge.Bottom) + S(18); TextBox raw = null; LinkLabel more = null;
                if (!string.IsNullOrWhiteSpace(details))
                {
                    more = new LinkLabel { Text = "Technical details", AutoSize = true, Location = new Point(S(77), y - S(8)) }; Look.Link(more);
                    raw = new TextBox { Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Text = details.Replace("\r", "").Replace("\n", Environment.NewLine), Font = Look.Mono(8.75f), Bounds = new Rectangle(S(80), y + S(18), inner, S(150)), Visible = false, BackColor = Ui.Soft, BorderStyle = BorderStyle.None };
                    Controls.Add(more); Controls.Add(raw); y += S(22);
                }
                var bar = new Panel { BackColor = Look.Page, Bounds = new Rectangle(0, y, W, S(62)) }; var x = W - S(24);
                for (var i = buttons.Length - 1; i >= 0; i--)
                {
                    var label = buttons[i]; var b = new Button { Text = label, AutoSize = false, Height = S(32), Width = Math.Max(S(88), TextRenderer.MeasureText(label, Font).Width + S(30)) }; x -= b.Width; b.Location = new Point(x, S(12)); x -= S(8);
                    var isPrimary = label == primary; Look.Dress(b, isPrimary && !danger, null, isPrimary && danger); b.Click += (s, a) => { Choice = label; DialogResult = DialogResult.OK; Close(); }; bar.Controls.Add(b);
                    // (what removes something is never the answer to a quick Enter: there, Enter keeps things as they are)
                    if (isPrimary && !danger) AcceptButton = b; if (i == buttons.Length - 1 && buttons.Length > 1 && !isPrimary) { CancelButton = b; if (danger) { AcceptButton = b; var keep = b; Shown += (s, a) => keep.Select(); } }
                }
                if (CancelButton == null && buttons.Length == 1) CancelButton = (IButtonControl)bar.Controls[0]; Controls.Add(bar); ClientSize = new Size(W, bar.Bottom);
                if (more != null) more.LinkClicked += (s, a) => { raw.Visible = !raw.Visible; more.Text = raw.Visible ? "Hide technical details" : "Technical details"; var grow = raw.Visible ? S(168) : -S(168); bar.Top += grow; ClientSize = new Size(W, ClientSize.Height + grow); };
            }
        }
        // (no title of its own: the first sentence of the text is the title, the rest the body)
        static void Split(ref string title, ref string body)
        {
            if (!string.IsNullOrEmpty(title) && title != "Ask My Model") return;
            var t = (body ?? "").Trim();
            var m = Regex.Match(t, @"^(.{3,140}?[.?!:])(\s+|$)", RegexOptions.Singleline);
            if (m.Success && !m.Groups[1].Value.Contains("\n")) { title = m.Groups[1].Value.TrimEnd(':'); body = t.Substring(m.Length).Trim(); }
            else { title = t.Length <= 140 ? t : "Ask My Model"; body = t.Length <= 140 ? "" : t; }
        }
        static string Show(IWin32Window owner, MsgKind kind, string title, string body, string details, string[] buttons, string primary, bool danger)
        {
            // (1.3.0) a person reads plain words; the technical details keep the server's own (masked) text
            title = Wording.Plain(title); body = body == null ? null : Wording.Plain(body);
            Split(ref title, ref body);
            using (var b = new Box(kind, title, body, details, buttons, primary, danger))
            {
                b.ShowDialog(owner);
                return b.Choice;
            }
        }

        // ---------------------------------------------------------------- the four kinds
        public static void Success(IWin32Window owner, string title, string body = null, string details = null) { Show(owner, MsgKind.Success, title, body, details, new[] { "OK" }, "OK", false); }
        public static void Info(IWin32Window owner, string title, string body = null, string details = null) { Show(owner, MsgKind.Info, title, body, details, new[] { "OK" }, "OK", false); }
        public static void Warning(IWin32Window owner, string title, string body = null, string details = null) { Show(owner, MsgKind.Warning, title, body, details, new[] { "OK" }, "OK", false); }
        public static void Problem(IWin32Window owner, string title, string body = null, string details = null) { Show(owner, MsgKind.Problem, title, body, details, new[] { "OK" }, "OK", false); }

        // A question with two answers; true for the first (the action). danger: the action removes or overwrites something.
        public static bool Confirm(IWin32Window owner, string title, string body, string action, string cancel = "Cancel", bool danger = false, MsgKind kind = MsgKind.Warning)
        {
            return Show(owner, kind, title, body, null, new[] { action, cancel }, action, danger) == action;
        }
        // Before something is removed: what goes, what it means, and whether it can be undone; the action named on its button.
        public static bool ConfirmRemove(IWin32Window owner, string what, string consequence, bool undoable, string action = "Remove")
        {
            var body = consequence + Environment.NewLine + Environment.NewLine + (undoable ? "You can undo this later by adding again." : "This can't be undone.");
            return Confirm(owner, "Remove " + what + "?", body, action, "Keep it", true);
        }
        // Three answers (Yes / No / Cancel style): the label chosen, or null when closed.
        public static string Choose(IWin32Window owner, string title, string body, params string[] answers)
        {
            return Show(owner, MsgKind.Info, title, body, null, answers, answers.Length > 0 ? answers[0] : null, false);
        }

        // A result whose text may hold the server's words ("Done." / "It did not work." and its output): the right kind,
        // the server's words made readable, the raw text folded away
        public static void Said(IWin32Window owner, bool ok, string title, string text)
        {
            var raw = Masker.Mask(text ?? "");
            // (1.6.5) an answer that never came: neither done nor failed ("The update was not installed" stood beside "it may be done")
            if (!ok && raw.Contains(ServerRules.Lost)) { Show(owner, MsgKind.Warning, (string.IsNullOrEmpty(title) || title == "Ask My Model" ? "The action" : title) + ": no answer came", ServerRules.Lost, null, new[] { "OK" }, "OK", false); return; }
            var cleaned = Regex.Replace(raw, @"^\s*(Done\.|It did not work\.|It did not work:)\s*", "");
            var plain = Friendly(cleaned);
            var head = string.IsNullOrEmpty(title) || title == "Ask My Model" ? (ok ? "Done" : "It didn't work") : title + (ok ? ": done" : " didn't work");
            var hasServerText = plain.Length > 0 && plain != cleaned.Trim();
            if (ok) Show(owner, MsgKind.Success, head, plain.Length > 0 ? plain : null, hasServerText ? raw : null, new[] { "OK" }, "OK", false);
            else Show(owner, MsgKind.Problem, head, plain.Length > 0 ? plain : "The server gave no reason.", hasServerText ? raw : null, new[] { "OK" }, "OK", false);
        }

        // The end of a server action, said the same way everywhere: a plain title, the readable lines, the raw text folded.
        public static void Result(IWin32Window owner, string what, bool ok, string serverText)
        {
            serverText = Masker.Mask(serverText ?? "");
            var plain = Friendly(serverText);
            if (ok) Success(owner, what + ": done", plain.Length > 0 ? plain : null, serverText);
            else Problem(owner, what + " didn't work", plain.Length > 0 ? plain : "The server gave no reason.", serverText);
        }
    }
}
