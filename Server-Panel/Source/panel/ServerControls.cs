// Ask My Model Server Panel - what the Servers window is drawn with (1.1.30): a card of rows (a coloured dot and a
// state, a bar with its numbers, a label and a value), the status pill, and the list of things that need attention.
// Drawn by hand so every number sits where a person expects it; no data and no logic here.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    public static class Ui
    {
        // (1.6.0) the documentation's colours, each with enough contrast on white
        public static readonly Color Green = Color.FromArgb(16, 124, 16), Red = Color.FromArgb(179, 38, 30), Amber = Color.FromArgb(138, 82, 0), Grey = Color.FromArgb(86, 99, 122),
            Blue = Color.FromArgb(76, 63, 214), Line = Color.FromArgb(226, 232, 240), Soft = Color.FromArgb(246, 248, 251), Ink = Color.FromArgb(27, 23, 64),  Track = Color.FromArgb(230, 236, 244);
        // (1.4.2) a link or option under the mouse
        public static readonly Color Hover = Color.FromArgb(239, 237, 253), BlueDark = Color.FromArgb(50, 40, 156);
        public static Color Of(Level l) { return l == Level.Problem ? Red : l == Level.Notice ? Amber : Green; }
        // (1.4.8) a dialog whose words need more room than drawn for them (Windows' text size above 100%) grows: each label and
        // button gets the height or width its words need, what is under or beside it moves, and the window grows with them
        // (1.6.0) and every dialog is built the same way: its name at the top, its content, its buttons on a band at the bottom; it comes up from
        // a short way below, and the window behind it steps back
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Form, object> fitted = new System.Runtime.CompilerServices.ConditionalWeakTable<Form, object>();
        public static Form Fit(Form f)
        {
            object once; if (fitted.TryGetValue(f, out once)) return f; fitted.Add(f, new object()); Hands.Ready();
            f.AutoScaleMode = AutoScaleMode.None; Look.Window(f); Shade.Behind(f); Shade.Rise(f); if (f.FormBorderStyle == FormBorderStyle.FixedDialog) Bare(f);
            if (K > 1f) { var c0 = f.ClientSize; f.Scale(new SizeF(K, K)); f.ClientSize = new Size(S(c0.Width), S(c0.Height)); }
            var all = f.Controls.Cast<Control>().ToList(); if (all.Any(c => c.Dock != DockStyle.None)) { foreach (var t in Look.All(f).OfType<TextBox>().Where(x => x.Dock == DockStyle.None).ToList()) Frames.Around(t); return f; }
            Heading(f, all); all = f.Controls.Cast<Control>().ToList(); Rows(f, all);
            var keep = all.ToDictionary(c => c, c => c.Anchor); foreach (var c in all) c.Anchor = AnchorStyles.Top | AnchorStyles.Left;
            f.SuspendLayout();
            foreach (var l in all.OfType<Label>().Where(x => !x.AutoSize && x.Text.Length > 0 && !(x is LinkLabel)).OrderBy(x => x.Top).ToList())
            {
                var need = TextRenderer.MeasureText(l.Text, l.Font, new Size(Math.Max(10, l.Width - l.Padding.Horizontal - S(6)), int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl).Height + l.Padding.Vertical + 2;
                var more = need - l.Height; if (more <= 0 || more > S(200)) continue;
                var end = l.Bottom; foreach (var c in all) if (c != l && c.Top >= end - 4) c.Top += more;
                l.Height = need; f.ClientSize = new Size(f.ClientSize.Width, f.ClientSize.Height + more);
            }
            foreach (var row in all.OfType<Button>().Where(x => x.Text.Length > 0).GroupBy(x => x.Top).ToList())
            {
                // (buttons on the right side keep their right edge and push the ones before them to the left; the others the ones after)
                Func<Button, int> want = b => Math.Max(S(84), TextRenderer.MeasureText(b.Text, b.Font).Width + S(28));
                foreach (var b in row.OrderBy(x => x.Left).ToList())
                {
                    var more = want(b) - b.Width; if (more <= 0) continue;
                    var last = row.Max(x => x.Right); var room = f.ClientSize.Width - S(16) - last;
                    if (room >= more) { foreach (var c in row) if (c.Left > b.Left) c.Left += more; }
                    else if (row.Min(x => x.Left) - more >= S(14)) { foreach (var c in row) if (c.Left < b.Left) c.Left -= more; b.Left -= more; }
                    else { foreach (var c in row) if (c.Left > b.Left) c.Left += more; f.ClientSize = new Size(f.ClientSize.Width + more, f.ClientSize.Height); }
                    b.Width += more;
                }
            }
            f.ResumeLayout(); foreach (var c in all) c.Anchor = keep.ContainsKey(c) ? keep[c] : AnchorStyles.Top | AnchorStyles.Left;
            foreach (var l in f.Controls.OfType<Label>().Where(x => x.Tag is More).ToList()) { var one = TextRenderer.MeasureText(l.Text, l.Font).Width; l.Width = Math.Min(l.Width - S(22), one + 1); f.Controls.Add(new InfoDot(((More)l.Tag).Text) { Location = new Point(l.Right, l.Top - S(2)) }); f.Controls[f.Controls.Count - 1].BringToFront(); }
            Band(f); return f;
        }
        // (1.7.0) a dialog without Windows' own bar, which said its name a second time: round corners, a cross, and it is moved by any empty
        // place in it. Its name stays for the taskbar and a screen reader
        [System.Runtime.InteropServices.DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int what, ref int v, int size);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ReleaseCapture();
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
        // what a window is about, as a picture beside its title
        static string IconOf(string t)
        {
            t = t.ToLowerInvariant(); foreach (var x in new[] { "approval key", Ico.Key, "password", Ico.Lock, "approve", Ico.Lock, "people", Ico.People, "person", Ico.People, "sign everyone", Ico.Leave, "sign out", Ico.Leave, "cloud", Ico.Cloud, "models", Ico.Layers, "ai settings", Ico.Settings, "ai reads", Ico.Robot, "engine", Ico.Robot, "restart", Ico.Restart, "web server settings", Ico.Settings, "address", Ico.Globe, "visual", Ico.Chart, "knowledge", Ico.Report, "update", Ico.Download, "node", Ico.Download, "roll back", Ico.Undo, "backup", Ico.Save, "server", Ico.Server }.Select((v, i) => new { v, i }).GroupBy(x => x.i / 2, x => x.v).Select(g => g.ToArray())) if (t.Contains(x[0])) return x[1];
            return Ico.Info;
        }
        internal static Panel Badge(string glyph, Color c, int size) { var p = new Panel { Size = new Size(S(size), S(size)), BackColor = Look.Page }; p.Paint += (s, a) => { a.Graphics.SmoothingMode = SmoothingMode.AntiAlias; using (var b = new SolidBrush(Motion.Mix(Color.White, c, 0.11f))) a.Graphics.FillEllipse(b, 0, 0, p.Width - 1, p.Height - 1); Ico.Draw(a.Graphics, glyph, S(size * 0.45f), p.ClientRectangle, c); }; return p; }
        // only the buttons that can be used now, side by side; the others are not there (they stood grey beside them)
        public static void Usable(Form f, params Button[] row)
        {
            var from = -1; Action lay = () => { var x = from; foreach (var b in row) { if (b.Visible != b.Enabled) b.Visible = b.Enabled; if (!b.Enabled) continue; b.Left = x; x += b.Width + S(8); } };
            f.Load += (s, a) => { from = row.Min(b => b.Left); lay(); foreach (var b in row) b.EnabledChanged += (o, e) => { if (f.IsHandleCreated && !f.IsDisposed) lay(); }; };
        }
        internal static void Bare(Form f)
        {
            f.FormBorderStyle = FormBorderStyle.None; f.HandleCreated += (s, a) => { var round = 2; try { DwmSetWindowAttribute(f.Handle, 33, ref round, 4); } catch (DllNotFoundException) { } };   // (33: the corners, with their thin line and shadow; an older Windows leaves them square)
            MouseEventHandler move = (s, a) => { if (a.Button != MouseButtons.Left) return; ReleaseCapture(); SendMessage(f.Handle, 0xA1, (IntPtr)2, IntPtr.Zero); };
            f.Load += (s, a) =>
            {
                f.MouseDown += move; foreach (var c in Look.All(f).Where(x => x is Label && !(x is LinkLabel) || x.GetType() == typeof(Panel))) c.MouseDown += move; if (!f.ControlBox) return;
                var name = f.Controls.OfType<Label>().Where(x => x.Top < S(30) && x.Font.Bold | x.Font.Name.Contains("Semibold") && x.Dock == DockStyle.None).OrderBy(x => x.Top).FirstOrDefault();
                if (name != null && !f.Controls.OfType<Panel>().Any(x => x.Top < S(40) && x.Width <= S(48) && x.Dock == DockStyle.None))
                {
                    var mark = Badge(IconOf(f.Text.Replace("Ask My Model", "") + " " + name.Text), Blue, 38); var left = Math.Max(S(16), name.Left + S(2)); var under = f.Controls.Cast<Control>().Where(x => x != name && x.Top >= name.Bottom - S(4) && x.Top < name.Bottom + S(12) && x.Height <= S(30) && x.Dock == DockStyle.None).ToList();
                    mark.Location = new Point(left, under.Count > 0 ? name.Top + (under.Max(x => x.Bottom) - name.Top - S(38)) / 2 : name.Top + (name.Height - S(38)) / 2); foreach (var x in under.Concat(new Control[] { name })) { x.Left += S(50); if (x is Label) x.Width = Math.Min(x.Width, f.ClientSize.Width - x.Left - S(16)); } f.Controls.Add(mark); mark.BringToFront(); mark.MouseDown += move;
                }
                foreach (var l in f.Controls.OfType<Label>().Where(x => x.Top < S(42) && x.Right > f.ClientSize.Width - S(50) && x.Dock == DockStyle.None)) { l.AutoSize = false; l.Width = Math.Max(S(60), f.ClientSize.Width - S(50) - l.Left); }
                // (a name that needs two lines now gets them, and what is below moves)
                if (name != null) { var need = Look.WrapHeight(name.Text, name.Font, name.Width - S(6)) + S(4); var more = need - name.Height; if (more > 0) { var end = name.Bottom - S(4); foreach (Control c in f.Controls) if (c != name && c.Dock == DockStyle.None && c.Top >= end) c.Top += more; name.Height = need; f.ClientSize = new Size(f.ClientSize.Width, f.ClientSize.Height + more); } }
                var close = new Button { Bounds = new Rectangle(f.ClientSize.Width - S(44), S(10), S(34), S(34)), Anchor = AnchorStyles.Top | AnchorStyles.Right, AccessibleName = "Close", TabIndex = 999 }; Look.Dress(close, false, Ico.Close); close.Click += (o, e) => { f.DialogResult = DialogResult.Cancel; f.Close(); }; f.Controls.Add(close); close.BringToFront();
            };
        }
        // fields and lists need more height than Windows' own: each row gets it, its words stand in its middle, and what is below moves down
        static void Rows(Form f, List<Control> all)
        {
            Func<Control, bool> field = c => c is Drop || c is TextBox && !((TextBox)c).Multiline; var h = S(32);
            foreach (var top in all.Where(field).Select(c => c.Top).Distinct().OrderBy(y => y).ToList().Select(y => y).ToList())
            {
                var row = all.Where(c => field(c) && !rowed.TryGetValue(c, out object o1)).OrderBy(c => c.Top).ToList(); if (row.Count == 0) break; var y0 = row[0].Top; row = row.Where(c => Math.Abs(c.Top - y0) < S(6)).ToList(); var end = row.Max(c => c.Bottom); var more = Math.Max(0, y0 + h - end) + S(2);
                foreach (var c in row) { object o2; if (!rowed.TryGetValue(c, out o2)) rowed.Add(c, new object()); }
                foreach (var c in all.Where(c => !row.Contains(c)))
                {
                    if (c.Top >= end - S(4)) c.Top += more;
                    else if (Math.Abs(c.Top - y0) < S(8) && c is Label && !(c is LinkLabel) && c.Height < h) { var w = c.Width; ((Label)c).AutoSize = false; c.Bounds = new Rectangle(c.Left, y0, Math.Max(w, TextRenderer.MeasureText(c.Text, c.Font).Width + 2), h); ((Label)c).TextAlign = ContentAlignment.MiddleLeft; }
                    else if (Math.Abs(c.Top - y0) < S(8) && c is Button) c.Bounds = new Rectangle(c.Left, y0, c.Width, h);
                }
                f.ClientSize = new Size(f.ClientSize.Width, f.ClientSize.Height + more);
                foreach (var c in row) { var d = c as Drop; if (d != null) { d.ItemHeight = h - S(6); d.Top = y0 + (h - d.Height) / 2; } else { c.Top = y0; Frames.Around((TextBox)c); } }
            }
            foreach (var t in all.OfType<TextBox>().Where(x => x.Multiline).ToList()) Frames.Around(t);
        }
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<Control, object> rowed = new System.Runtime.CompilerServices.ConditionalWeakTable<Control, object>();
        // the name of the dialog in it, once: the last part of its title, unless its first line is a heading already
        static void Heading(Form f, List<Control> all)
        {
            var first = all.OfType<Label>().Where(l => !(l is LinkLabel) && l.Text.Length > 0).OrderBy(l => l.Top).FirstOrDefault();
            if (first != null && first.Font.Name == "Segoe UI Semibold" && first.Top < S(30)) { first.Font = Look.F(14f, true); first.UseMnemonic = false; if (!first.AutoSize && first.Height < S(30)) { var more = S(30) - first.Height; foreach (var c in all) if (c != first && c.Top >= first.Bottom - S(4)) c.Top += more; first.Height = S(30); f.ClientSize = new Size(f.ClientSize.Width, f.ClientSize.Height + more); } return; }
            var name = f.Text.Contains(" - ") ? f.Text.Substring(f.Text.LastIndexOf(" - ", StringComparison.Ordinal) + 3).Trim() : ""; if (name.Length == 0) return;
            var down = S(42); f.SuspendLayout(); foreach (var c in all) { var a = c.Anchor; c.Anchor = AnchorStyles.Top | AnchorStyles.Left; c.Top += down; c.Anchor = a; }
            f.ClientSize = new Size(f.ClientSize.Width, f.ClientSize.Height + down); var left = all.Count == 0 ? S(16) : Math.Max(S(12), all.Where(c => c.Visible || true).Min(c => c.Left));
            f.Controls.Add(new Label { Text = char.ToUpperInvariant(name[0]) + name.Substring(1), UseMnemonic = false, AutoSize = false, AutoEllipsis = true, Font = Look.F(14f, true), ForeColor = Ink, Bounds = new Rectangle(left - S(3), S(14), f.ClientSize.Width - 2 * left, S(30)), TextAlign = ContentAlignment.MiddleLeft }); f.ResumeLayout();
        }
        // the last row of buttons (and a line of words beside them) on a quiet band
        static void Band(Form f)
        {
            var enter = f.AcceptButton; var esc = f.CancelButton;   // (1.6.5: a button that moves to the band leaves the form for a moment, and Enter and Escape were dead after it)
            var all = f.Controls.Cast<Control>().ToList(); var buttons = all.OfType<Button>().ToList(); if (buttons.Count == 0) return;
            var low = buttons.Max(b => b.Top); var row = buttons.Where(b => Math.Abs(b.Top - low) < S(12)).ToList(); int top = row.Min(b => b.Top), h = S(32); if (all.Any(c => !row.Contains(c) && c.Top > top + S(10) && !(c is Label))) return;
            var y = Math.Max(top - S(12), all.Where(c => !row.Contains(c) && c.Bottom <= top + S(2)).Select(c => c.Bottom + S(12)).DefaultIfEmpty(0).Max());
            var band = new Panel { BackColor = Look.Page, Bounds = new Rectangle(0, y, f.ClientSize.Width, h + S(28)) };
            foreach (var c in all.Where(c => row.Contains(c) || c is Label && c.Bottom > top + S(4)).OrderBy(c => c.TabIndex).ToList()) { var b = c as Button; f.Controls.Remove(c); c.Anchor = AnchorStyles.Top | AnchorStyles.Left; if (b != null) { b.Height = h; c.Top = S(12); } else { c.Top = S(6); c.Height = Math.Min(c.Height, h + S(12)); ((Label)c).TextAlign = ContentAlignment.MiddleLeft; c.Height = h + S(12); } c.BackColor = Look.Page; band.Controls.Add(c); }
            // (the buttons at the right end: one gap, one margin)
            var x = f.ClientSize.Width - S(16); foreach (var b in band.Controls.OfType<Button>().Where(b => b.Left > f.ClientSize.Width / 2).OrderByDescending(b => b.Left).ToList()) { b.Left = x - b.Width; x = b.Left - S(8); }
            f.Controls.Add(band); f.ClientSize = new Size(f.ClientSize.Width, band.Bottom); band.Dock = DockStyle.Bottom; f.AcceptButton = enter; f.CancelButton = esc;
        }
        public static GraphicsPath Round(Rectangle r, int radius)
        {
            var d = radius * 2; var p = new GraphicsPath();
            p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90); p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure(); return p;
        }
    }

    public enum RowKind { Value, Dot, Bar, Wrap, Pill, Head, Note }
    // (1.4.1) a link at the end of a card row: what it opens and a tip. Only links this person may use are made: a viewer
    // never sees an admin's (the server would refuse the action anyway)
    public sealed class RowLink { public string Text = "", Tip = ""; public Action Act; public bool Enabled = true, Quiet;   /* Quiet: the tip is for a screen reader only, the words beside it say it already */ }
    // (1.4.1) the links of a card or notice: where each was drawn, a hand over them, a tip, and the click
    internal sealed class LinkHits
    {
        readonly List<Tuple<Rectangle, RowLink>> hits = new List<Tuple<Rectangle, RowLink>>();
        readonly ToolTip tip = Look.Tips();
        RowLink over; Rectangle overRect = Rectangle.Empty;
        public void Clear() { hits.Clear(); }
        // (1.4.2) the link under the mouse is drawn with a soft background (a card or notice paints it anew)
        public bool IsOver(Rectangle r) { return overRect == r && !r.IsEmpty; }
        public void Add(Rectangle r, RowLink l) { hits.Add(Tuple.Create(r, l)); }
        RowLink At(Point p) { var h = hits.FirstOrDefault(x => x.Item1.Contains(p)); return h == null ? null : h.Item2; }
        public void Move(Control c, Point p)
        {
            var h = hits.FirstOrDefault(x => x.Item1.Contains(p));
            var l = h == null ? null : h.Item2;
            var r = h == null ? Rectangle.Empty : h.Item1;
            c.Cursor = l != null && l.Enabled ? Cursors.Hand : Cursors.Default;
            if (r == overRect) return;
            over = l; overRect = r; c.Invalidate();
            if (l == null || l.Quiet) { tip.Hide(c); tip.SetToolTip(c, ""); } else tip.SetToolTip(c, l.Enabled ? l.Tip : "Admins only" + (l.Tip.Length > 0 ? ": " + l.Tip : ""));
        }
        public void Leave(Control c) { var was = !overRect.IsEmpty; over = null; overRect = Rectangle.Empty; c.Cursor = Cursors.Default; tip.Hide(c); if (was) c.Invalidate(); }
        public void Click(Point p) { var l = At(p); if (l != null && l.Enabled && l.Act != null) l.Act(); }
        // (1.4.8) by keyboard: Tab reaches the card, the arrows its links, Enter or Space opens the one framed
        int at = -1;
        public int Count { get { return hits.Count(x => x.Item2.Enabled); } }
        // (1.6.5) in reading order, for the keyboard and for a screen reader
        internal List<Tuple<Rectangle, RowLink>> On { get { return hits.Where(x => x.Item2.Enabled).OrderBy(x => x.Item1.Y).ThenBy(x => x.Item1.X).ToList(); } }
        internal int Framed { get { return Math.Max(0, Math.Min(at, Count - 1)); } }
        internal void Tell(Control c) { var a = c.IsHandleCreated && Count > 0 ? c.AccessibilityObject as Control.ControlAccessibleObject : null; if (a != null) a.NotifyClients(AccessibleEvents.Focus, Framed); }
        public bool Key(Control c, Keys k)
        {
            var on = On;
            if (on.Count == 0) return false;
            if (k == Keys.Right || k == Keys.Down) at = Math.Min(on.Count - 1, at + 1);
            else if (k == Keys.Left || k == Keys.Up) at = Math.Max(0, at - 1);
            else if ((k == Keys.Enter || k == Keys.Space) && at >= 0 && at < on.Count) { var l = on[at].Item2; if (l.Act != null) l.Act(); return true; }
            else return false;
            c.Invalidate(); Tell(c); return true;
        }
        public void Frame(Control c, Graphics g)
        {
            if (!c.Focused) return;
            var on = On;
            if (on.Count == 0) return;
            at = Math.Max(0, Math.Min(at, on.Count - 1));
            Hands.Ring(g, Rectangle.Inflate(on[at].Item1, S(2), 0), S(5), Ui.Blue);
        }
        public static readonly Font LinkFont = Look.F(9.5f, true), HotFont = Look.F(9.5f, true, FontStyle.Underline);
        // the links at the right end of a row, right to left; returns the width they take (0: none)
        public int Draw(Graphics g, IList<RowLink> links, int right, int y)
        {
            if (links == null || links.Count == 0) return 0;
            var x = right;
            for (var i = links.Count - 1; i >= 0; i--)
            {
                var l = links[i];
                var w = TextRenderer.MeasureText(g, l.Text, LinkFont).Width;
                x -= w;
                var r = new Rectangle(x, y + S(3), w, S(24));
                var hot = IsOver(r);
                if (hot) using (var path = Ui.Round(Rectangle.Inflate(r, S(6), 0), S(5))) using (var b = new SolidBrush(Ui.Hover)) g.FillPath(b, path);
                TextRenderer.DrawText(g, l.Text, LinkFont, r, !l.Enabled ? Color.FromArgb(160, 160, 160) : hot ? Ui.BlueDark : Ui.Blue, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix);
                Add(r, l);
                x -= S(14);
            }
            return right - x;
        }
    }
    public sealed class CardRow
    {
        public RowKind Kind; public string Left = "", Right = ""; public Color Color = Ui.Grey; public double Fill; public Level Level;
        public readonly List<RowLink> Links = new List<RowLink>();
        // (1.7.0) what else there is to know about it, on the right when the row is clicked; its picture (rows of Home)
        public readonly List<Tuple<string, string>> Facts = new List<Tuple<string, string>>(); public string Icon; public bool Face;   // (Face: a person, shown with the letters of the name)
        // (1.7.1) Ask My Model's part of a bar (orange), the rest in the bar's own colour; a fact with a bar under it: how much of the whole, and its colour
        public double Own = double.NaN; public readonly Dictionary<string, Tuple<double, Color>> Shares = new Dictionary<string, Tuple<double, Color>>();
        public const string Title = "#";   // (a fact with this value is a heading in the details)
        public CardRow Mine(double own) { Own = own; return this; }
        public CardRow Share(string name, string value, double share, Color c) { Fact(name, value); if (!string.IsNullOrEmpty(value) && !double.IsNaN(share)) Shares[Wording.Plain(name)] = Tuple.Create(share, c); return this; }
        public CardRow Fact(string name, string value) { if (!string.IsNullOrEmpty(value)) Facts.Add(Tuple.Create(Wording.Plain(name), Wording.Plain(value, false))); return this; }
        // (1.4.1) a link at the row's right end. enabled: false when this person can't use it (a viewer and an admin's
        // action, or nothing to act on): then it is not shown at all (the owner: a viewer sees only what is theirs)
        public CardRow Link(string text, Action act, string tip = "", bool enabled = true) { if (enabled) Links.Add(new RowLink { Text = text, Act = act, Tip = tip ?? "" }); return this; }
        public static CardRow Value(string left, string right) { return new CardRow { Kind = RowKind.Value, Left = left, Right = right }; }
        public static CardRow Dot(Color c, string left, string right) { return new CardRow { Kind = RowKind.Dot, Left = left, Right = right, Color = c }; }
        public static CardRow Bar(string left, string right, double fill, Color c) { return new CardRow { Kind = RowKind.Bar, Left = left, Right = right, Fill = fill, Color = c }; }
        public static CardRow Wrap(string text) { return new CardRow { Kind = RowKind.Wrap, Left = text }; }
        // (1.6.0) an explanation: behind the sign beside the card's title, not in the way of what the card says
        public static CardRow Note(string text) { return new CardRow { Kind = RowKind.Note, Left = text }; }
        // (1.5.0) a small heading inside a card: a long card reads in parts
        public static CardRow Head(string text) { return new CardRow { Kind = RowKind.Head, Left = text }; }
        public static CardRow Pill(string left, string text, Level l) { return new CardRow { Kind = RowKind.Pill, Left = left, Right = text, Level = l }; }
    }

    // (1.6.5) what a card draws as a link is, for a screen reader, a button with a name, a place and a press (it said nothing)
    internal sealed class DrawnLinks : Control.ControlAccessibleObject
    {
        readonly Control c; readonly LinkHits hits; readonly List<One> made = new List<One>();
        internal DrawnLinks(Control c, LinkHits h) : base(c) { this.c = c; hits = h; } public override AccessibleRole Role { get { return c.TabStop ? AccessibleRole.ToolBar : AccessibleRole.Grouping; } }   // (UI Automation shows the children of a tool bar, not of a plain group)
        // (the places are known once it is painted: a card scrolled out of sight is painted once, for nobody to see)
        public override int GetChildCount() { if (hits.Count == 0 && c.TabStop && c.Width > 0 && c.Height > 0 && c.IsHandleCreated) using (var b = new Bitmap(c.Width, c.Height)) c.DrawToBitmap(b, new Rectangle(0, 0, c.Width, c.Height)); return hits.Count; }
        public override AccessibleObject GetChild(int i) { if (i < 0 || i >= GetChildCount()) return null; while (made.Count <= i) made.Add(new One(this, made.Count)); return made[i]; }
        public override AccessibleObject GetFocused() { return c.Focused && hits.Count > 0 ? GetChild(hits.Framed) : base.GetFocused(); }
        sealed class One : AccessibleObject
        {
            readonly DrawnLinks of; readonly int i; internal One(DrawnLinks o, int n) { of = o; i = n; }
            Tuple<Rectangle, RowLink> It { get { return of.hits.On.ElementAtOrDefault(i); } }
            public override string Name { get { return It == null ? "" : It.Item2.Text; } set { } }
            public override string Description { get { return It == null ? "" : It.Item2.Tip; } }
            public override AccessibleRole Role { get { return AccessibleRole.PushButton; } }
            public override AccessibleObject Parent { get { return of; } }
            public override Rectangle Bounds { get { return It == null || !of.c.IsHandleCreated ? Rectangle.Empty : of.c.RectangleToScreen(It.Item1); } }
            public override AccessibleStates State { get { return It == null ? AccessibleStates.Invisible : AccessibleStates.Focusable | (of.c.Focused && of.hits.Framed == i ? AccessibleStates.Focused : AccessibleStates.None); } }
            public override string DefaultAction { get { return "Press"; } }
            public override void DoDefaultAction() { var l = It; if (l != null && l.Item2.Act != null) of.c.BeginInvoke(l.Item2.Act); }
        }
    }

    // (1.4.2) one choice of a few, as a card: its title, what it means, a radio mark; a soft background under the mouse and a
    // blue border when chosen. Click, Space or Enter chooses it.
    public sealed class ChoiceCard : Control
    {
        public string Title = "", Detail = ""; bool chosen; readonly Glow hot;
        public event EventHandler Chosen;
        readonly Font bold = Look.F(10f, true);
        public ChoiceCard() { hot = new Glow(this, "hot"); DoubleBuffered = true; ResizeRedraw = true; Font = Look.F(9.25f); Cursor = Cursors.Hand; TabStop = true; BackColor = Color.White; }
        public bool Selected { get { return chosen; } set { var other = chosen != value; chosen = value; Invalidate(); if (other && IsHandleCreated) AccessibilityNotifyClients(AccessibleEvents.StateChange, -1); } }
        // (1.6.5) a screen reader hears "radio button, checked" and the card's own title
        protected override AccessibleObject CreateAccessibilityInstance() { return new Spoken(this); }
        sealed class Spoken : ControlAccessibleObject
        {
            readonly ChoiceCard c; internal Spoken(ChoiceCard x) : base(x) { c = x; }
            public override string Name { get { return c.Title; } set { } }
            public override string Description { get { return c.Detail; } }
            public override AccessibleRole Role { get { return AccessibleRole.RadioButton; } }
            public override AccessibleStates State { get { return base.State | (c.chosen ? AccessibleStates.Checked : AccessibleStates.None); } }
            public override string DefaultAction { get { return "Choose"; } }
            public override void DoDefaultAction() { c.BeginInvoke((Action)c.Choose); }
        }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hot.To(1); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hot.To(0, 120); }
        // the height its words need at a width
        public int Need(int w) { return S(38) + Look.WrapHeight(Detail, Font, w - S(64)) + S(16); }
        protected override void OnClick(EventArgs e) { base.OnClick(e); Focus(); Choose(); }
        protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (e.KeyCode == Keys.Space || e.KeyCode == Keys.Enter) { Choose(); e.Handled = true; } }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
        void Choose() { if (Chosen != null) Chosen(this, EventArgs.Empty); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Parent == null ? Look.Page : Parent.BackColor); var box = new Rectangle(1, 1, Width - 3, Height - 3);
            Look.Box(g, box, S(8), chosen ? Color.FromArgb(247, 246, 254) : Motion.Mix(Color.White, Look.Hover, hot.V), chosen ? Ui.Blue : Motion.Mix(Ui.Line, Look.EdgeHot, hot.V), chosen ? S(1.8f) : 1f);
            // the radio mark
            var m = new Rectangle(S(17), S(15), S(16), S(16)); using (var pen = new Pen(chosen ? Ui.Blue : Look.EdgeHot, S(1.6f))) g.DrawEllipse(pen, m); if (chosen) using (var b = new SolidBrush(Ui.Blue)) g.FillEllipse(b, Rectangle.Inflate(m, -S(4), -S(4)));
            Look.Text(g, Title, bold, new Rectangle(S(46), S(11), Width - S(62), S(24)), Ui.Ink); Look.Wrap(g, Detail, Font, new Rectangle(S(46), S(36), Width - S(62), Height - S(42)), Ui.Grey);
            if (Focused) Hands.Ring(g, Rectangle.Inflate(box, -S(3), -S(3)), S(6), Ui.Blue);
        }
    }

    // "Healthy" / "Needs attention": a light and words
    public sealed class Pill : Control
    {
        Level level; bool grey; float glow = 1; public Level Is { get { return level; } }
        public Pill() { TabStop = false; AccessibleRole = AccessibleRole.StaticText; DoubleBuffered = true; Font = Look.F(9.5f); Height = S(26); Width = S(150); }
        public void Set(string text, Level l, bool neutral = false)
        {
            var changed = Text != text; Text = text; level = l; grey = neutral; AccessibleName = text; Width = TextRenderer.MeasureText(text, Font).Width + S(24); Invalidate();
            // (a state that has changed is seen: its light spreads once)
            if (changed && l == Level.Problem && IsHandleCreated) AccessibilityNotifyClients(AccessibleEvents.SystemAlert, -1);
            if (changed) Motion.Go(this, "new", 600, t => { glow = t; Invalidate(); });
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.Clear(Parent == null ? Look.Page : Parent.BackColor); g.SmoothingMode = SmoothingMode.AntiAlias; var c = grey ? Ui.Grey : Ui.Of(level);
            float x = S(9f), y = Height / 2f, d = S(4.5f); if (glow < 1) { var w = d + S(6f) * glow; using (var b = new SolidBrush(Color.FromArgb((int)(130 * (1 - glow)), c))) g.FillEllipse(b, x - w, y - w, 2 * w, 2 * w); }
            using (var b = new SolidBrush(c)) g.FillEllipse(b, x - d, y - d, 2 * d, 2 * d); Look.Text(g, Text, Font, new Rectangle(S(19), 0, Width - S(18), Height - 1), grey || level == Level.Ok ? Ui.Grey : Ui.Of(level));
        }
    }

    // What there is to do: each notice with its light, what happened, what to do, and the button that does it (1.5.0: a white card
    // whose words wrap; before, a long line was cut off). Its height follows its words: Need(width).
    public sealed class Notices : Drawn
    {
        List<Warning> items = new List<Warning>();
        readonly Font bold = Look.F(9.75f, true), head = Look.F(11f, true);
        // (1.4.1) a notice's fix button: what it does (by the notice's Do), and whether this person may use it
        public Action<Warning> OnDo; public Func<Warning, bool> CanDo;
        public int Lines { get { return items.Count; } }
        // (1.7.0) a long list shows its first three; the rest one click away. No box around it: a line between two is enough
        bool all; public Action Unfolded; List<Warning> Seen { get { return all || items.Count <= 4 ? items : items.Take(3).ToList(); } } int More_ { get { return items.Count <= 4 ? 0 : S(38); } }
        public Notices() { AccessibleName = "Recommended actions"; Visible = false; }
        public void Set(IEnumerable<Warning> w)
        {
            items = w.OrderByDescending(x => x.Level).Select(x => new Warning(x.Level, Wording.Plain(x.Text), x.Fix == null ? null : Wording.Plain(x.Fix)).With(x.Do, x.DoLabel)).ToList();
            Visible = items.Count > 0; AccessibleDescription = string.Join("; ", items.Select(x => (x.Level == Level.Problem ? "Problem: " : "Notice: ") + x.Text + " " + x.Fix)); Invalidate();
        }
        public bool May(Warning w) { return Can(w); }
        bool Can(Warning w) { return !string.IsNullOrEmpty(w.Do) && !string.IsNullOrEmpty(w.DoLabel) && (CanDo == null || CanDo(w)); }
        int ButtonWidth(Warning w) { return Can(w) ? TextRenderer.MeasureText(w.DoLabel, bold).Width + S(28) : 0; }
        // (a fix that only repeats the button's own words is not said twice)
        string Todo(Warning w) { var f = (w.Fix ?? "").Trim(); return f.Length == 0 || Can(w) && string.Equals(f.TrimEnd('.', ' '), w.DoLabel.TrimEnd('.', ' '), StringComparison.OrdinalIgnoreCase) ? "" : f; }
        int RowHeight(Warning w, int width) { var tw = TextWidth(w, width); return Math.Max(S(56), S(15) + Look.WrapHeight(w.Text, bold, tw) + (Todo(w).Length > 0 ? S(2) + Look.WrapHeight(Todo(w), Font, tw) : 0) + S(13)); }
        int TextWidth(Warning w, int width) { var b = ButtonWidth(w); return width - S(38) - S(4) - (b > 0 ? b + S(16) : 0); }
        public int Need(int width) { return items.Count == 0 ? 0 : S(34) + Seen.Sum(x => RowHeight(x, width)) + More_ + S(2); }
        protected override void Paint_(Graphics g)
        {
            if (items.Count == 0) return;
            Look.Text(g, "Recommended actions (" + items.Count + ")", head, new Rectangle(-S(3), 0, Width, S(28)), Ui.Ink);
            var y = S(35);
            foreach (var w in Seen)
            {
                var h = RowHeight(w, Width); int bw = ButtonWidth(w), tw = TextWidth(w, Width); Look.Rule(g, 0, y, Width);
                Ico.Draw(g, w.Level == Level.Problem ? Ico.Error : Ico.Warn, S(17f), new Rectangle(S(4), y + S(15), S(20), S(20)), Ui.Of(w.Level));
                var th = Look.WrapHeight(w.Text, bold, tw); var one = Todo(w).Length == 0 && th < S(26);
                Look.Wrap(g, w.Text, bold, new Rectangle(S(38), y + (one ? (h - th) / 2 : S(14)), tw, th + 2), Ui.Ink);
                if (Todo(w).Length > 0) Look.Wrap(g, Todo(w), Font, new Rectangle(S(38), y + S(16) + th, tw, h - th - S(16)), Ui.Grey);
                // (only a fix this person may run gets a button)
                if (bw > 0)
                {
                    var br = new Rectangle(Width - S(2) - bw, y + (h - S(32)) / 2, bw, S(32)); var hot = Hits.IsOver(br);
                    Look.Box(g, br, S(6), hot ? Look.Hover : Color.White, hot ? Look.EdgeHot : Look.Edge);
                    Look.Text(g, w.DoLabel, bold, br, Ui.Blue, TextFormatFlags.HorizontalCenter);
                    var item = w; Hits.Add(br, new RowLink { Text = w.DoLabel, Tip = w.Fix ?? "", Act = () => { if (OnDo != null) OnDo(item); } });
                }
                y += h;
            }
            Look.Rule(g, 0, y, Width); if (More_ == 0) return; var mr = new Rectangle(0, y + S(3), Width - 1, S(32)); if (Hits.IsOver(mr)) Look.Fill(g, mr, S(6), Look.Side); Ico.Draw(g, all ? Ico.Up : Ico.Down, S(10f), new Rectangle(S(6), mr.Y, S(16), mr.Height), Ui.Grey);
            var words = all ? "Show fewer" : "Show " + (items.Count - 3) + " more"; Look.Text(g, words, Font, new Rectangle(S(38), mr.Y, Width - S(50), mr.Height), Ui.Blue); Hits.Add(mr, new RowLink { Text = words, Act = () => { all = !all; Invalidate(); if (Unfolded != null) Unfolded(); } });
        }
    }
}
