// Ask My Model Server Panel - windows that say one thing at a time (1.6.0, 29 Dec 2026, the owner: "the pop-up windows and some pages are too
// much clutter, there is only text and text; organise them better, like the big companies").
//   Sheet     a dialog made of rows: its name, one line on what it is for, its rows, its buttons on a band
//   Setting   a row like in Windows' Settings: a name and one short line at the left, what is chosen or pressed at the right
//   Field     a label above its field, a short help line below
//   InfoDot   the small sign that holds the longer explanation: point at it, or click it
// Rows can come and go (what belongs to a choice shows with that choice); the window's height glides. No data and no server logic here.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    // the longer words behind a label's sign (Ui.Fit makes the sign)
    public sealed class More { public readonly string Text; public More(string t) { Text = t; } }

    public sealed class InfoDot : Control
    {
        readonly string text; readonly Glow hot; static ToolTip tip;
        public InfoDot(string t)
        {
            text = Wrap(t, 62); hot = new Glow(this, "hot"); SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.Selectable, true); Size = S(22, 22); TabStop = true; Cursor = Cursors.Hand; AccessibleRole = AccessibleRole.HelpBalloon; AccessibleName = "More about this"; AccessibleDescription = t;
            if (tip == null) tip = Look.Tips(250);
        }
        // lines of a length that is easy to read
        public static string Wrap(string t, int max)
        {
            return string.Join(Environment.NewLine, (t ?? "").Replace("\r", "").Split('\n').Select(p => { var l = new List<string> { "" }; foreach (var w in p.Split(' ')) { if (l[l.Count - 1].Length + w.Length + 1 > max && l[l.Count - 1].Length > 0) l.Add(""); l[l.Count - 1] += (l[l.Count - 1].Length > 0 ? " " : "") + w; } return string.Join(Environment.NewLine, l); }));
        }
        void Open() { tip.Show(text, this, S(4), Height + S(4), 30000); }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hot.To(1); Open(); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hot.To(0); if (!Focused) tip.Hide(this); }
        protected override void OnClick(EventArgs e) { base.OnClick(e); Focus(); Open(); }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); if (Hands.Keyboard) Open(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); tip.Hide(this); }
        protected override void OnPaint(PaintEventArgs e) { var g = e.Graphics; g.Clear(Parent == null ? Look.Page : Parent.BackColor); Ico.Draw(g, Ico.Info, S(14f), ClientRectangle, Motion.Mix(Look.EdgeHot, Ui.Blue, hot.V)); if (Focused) Hands.Ring(g, Rectangle.Inflate(ClientRectangle, -S(2), -S(2)), S(5), Ui.Blue); }
    }

    // ---------------------------------------------------------------- the rows
    public sealed class Setting : Panel
    {
        readonly Label name, line; readonly Control right; readonly InfoDot dot; public bool First;
        static int Beside(Control c) { return c == null ? 0 : c.Width + S(20); }
        public Setting(string title, string say, Control at, string info = null)
        {
            BackColor = Look.Page; right = at; name = new Label { Text = title, UseMnemonic = false, AutoSize = false, AutoEllipsis = true, Font = Look.F(9.75f, true), ForeColor = Ui.Ink }; line = new Label { Text = say, UseMnemonic = false, AutoSize = false, Font = Look.F(9f), ForeColor = Ui.Grey };
            Controls.Add(name); Controls.Add(line); if (at != null) { if (at is Button && at.AccessibleName == null) { Action named = () => at.AccessibleName = at.Text + ", " + title; named(); at.TextChanged += (s, a) => named(); } else if (at.AccessibleName == null) at.AccessibleName = title; Controls.Add(at); } if (info != null) Controls.Add(dot = new InfoDot(info)); Lay();
        }
        public string Say { get { return line.Text; } set { if (line.Text == value) return; line.Text = value; Lay(); } }
        public Color Ink { set { line.ForeColor = value; } }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }
        void Lay()
        {
            if (Width < S(60) || name == null) return; var w = Width - Beside(right); var nw = Math.Min(w - (dot == null ? 0 : S(24)), TextRenderer.MeasureText(name.Text, name.Font).Width + S(2)); var lh = Look.WrapHeight(line.Text, line.Font, w - S(6)); var h = S(13) + S(20) + (lh > 0 ? lh + S(2) : 0) + S(13); if (right != null) h = Math.Max(h, right.Height + S(20));
            var top = (h - S(20) - (lh > 0 ? lh + S(2) : 0)) / 2; name.Bounds = new Rectangle(-S(3), top, nw, S(20)); line.Bounds = new Rectangle(-S(3), top + S(21), w, lh + S(2)); if (dot != null) dot.Location = new Point(nw - S(2), top - S(1)); if (right != null) right.Location = new Point(Width - right.Width, (h - right.Height) / 2); if (Height != h) Height = h;
        }
        protected override void OnPaint(PaintEventArgs e) { base.OnPaint(e); if (!First) Look.Rule(e.Graphics, 0, 0, Width); }
    }

    public sealed class Field : Panel
    {
        readonly Label name, help; readonly InfoDot dot; public readonly Control Box; readonly int wide;
        public Field(string label, Control box, string say = null, string info = null, int width = 0)
        {
            BackColor = Look.Page; Box = box; wide = width; name = new Label { Text = label, UseMnemonic = false, AutoSize = false, Font = Look.F(9f, true), ForeColor = Ui.Ink }; help = new Label { Text = say ?? "", UseMnemonic = false, AutoSize = false, Font = Look.F(9f), ForeColor = Ui.Grey };
            if (box.AccessibleName == null) box.AccessibleName = label; Controls.Add(name); Controls.Add(box); Controls.Add(help); if (info != null) Controls.Add(dot = new InfoDot(info)); box.Bounds = new Rectangle(0, S(22), S(200), S(32)); var t = box as TextBox; if (t != null) Frames.Around(t); else { var d = box as Drop; if (d != null) d.ItemHeight = S(26); } Lay();
        }
        public string Help { get { return help.Text; } set { if (help.Text == value) return; help.Text = value; Lay(); var s = FindForm() as Sheet; if (s != null) s.Arrange(true); } }
        public string Label_ { set { name.Text = value; Lay(); } }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }
        void Lay()
        {
            if (Width < S(60) || name == null) return; var w = wide > 0 ? Math.Min(wide, Width) : Width; name.Bounds = new Rectangle(-S(3), 0, Math.Min(w, TextRenderer.MeasureText(name.Text, name.Font).Width + S(3)), S(20)); if (dot != null) dot.Location = new Point(name.Right - S(4), -S(1)); var t = Box as TextBox; if (t != null) Box.Width = w - 2 * S(9) - 1; else Box.Width = w;
            var hh = Look.WrapHeight(help.Text, help.Font, Width - S(6)); help.Bounds = new Rectangle(-S(3), S(57), Width, hh + S(2)); var h = S(56) + (hh > 0 ? hh + S(4) : 0) + S(10); if (Height != h) Height = h; Invalidate();
        }
    }

    // two fields side by side; the first takes its share of the width
    public sealed class Pair : Panel
    {
        readonly Field a, b; readonly double share;
        public Pair(Field x, Field y, double part) { BackColor = Look.Page; a = x; b = y; share = part; Controls.Add(a); Controls.Add(b); a.SizeChanged += (s, e) => Lay(); b.SizeChanged += (s, e) => Lay(); Lay(); }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }
        void Lay() { if (a == null || b == null || Width < S(100)) return; var gap = S(16); var w = (int)((Width - gap) * share); a.Bounds = new Rectangle(0, 0, w, a.Height); b.Bounds = new Rectangle(w + gap, 0, Width - w - gap, b.Height); var h = Math.Max(a.Height, b.Height); if (Height != h) Height = h; }
    }

    // a heading between rows; with a number: one step of several, ticked when it is done
    public sealed class Part : Control
    {
        readonly int step; bool done; readonly Font f = Look.F(10.5f, true), n = Look.F(8.75f, true);
        public Part(string text, int number = 0) { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); Text = text; step = number; Height = S(38); TabStop = false; }
        public bool Done { get { return done; } set { if (done == value) return; done = value; Invalidate(); } }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.Clear(Look.Page); g.SmoothingMode = SmoothingMode.AntiAlias; var x = -S(3);
            if (step > 0) { var c = new Rectangle(0, S(7), S(22), S(22)); using (var b = new SolidBrush(done ? Ui.Green : Ui.Blue)) g.FillEllipse(b, c); if (done) Ico.Draw(g, Ico.Ok, S(11f), c, Color.White); else Look.Text(g, step.ToString(), n, new Rectangle(c.X, c.Y, c.Width + 1, c.Height), Color.White, TextFormatFlags.HorizontalCenter | TextFormatFlags.NoPadding); x = S(29); }
            Look.Text(g, Text, f, new Rectangle(x, S(6), Width - x, S(24)), Ui.Ink);
        }
    }

    // ---------------------------------------------------------------- the window
    public class Sheet : Form
    {
        readonly List<Control> rows = new List<Control>(); readonly HashSet<Control> off = new HashSet<Control>(); readonly Label about; readonly Panel band, body = new Panel { BackColor = Look.Page }; readonly int side = S(24), wide; Label bandSay; bool arranging;
        public Sheet(string title, string say, int width, string info = null)
        {
            Text = "Ask My Model - " + title; FormBorderStyle = FormBorderStyle.FixedDialog; MinimizeBox = MaximizeBox = ShowInTaskbar = ShowIcon = false; StartPosition = FormStartPosition.CenterParent; AutoScaleMode = AutoScaleMode.None; Font = Look.F(9.5f); BackColor = Look.Page; wide = S(width); Hands.Ready(); Shade.Behind(this); Shade.Rise(this); Ui.Bare(this);
            var head = new Label { Text = title, UseMnemonic = false, Font = Look.F(14f, true), ForeColor = Ui.Ink, Bounds = new Rectangle(side - S(4), S(18), wide - 2 * side, S(30)), AutoEllipsis = true }; Controls.Add(head);
            var w = wide - 2 * side - (info == null ? 0 : S(26)); about = new Label { Text = say, UseMnemonic = false, ForeColor = Ui.Grey, Bounds = new Rectangle(side - S(3), S(50), w + S(6), say.Length == 0 ? 0 : Look.WrapHeight(say, Font, w) + S(4)) }; Controls.Add(about);
            if (info != null) { var one = TextRenderer.MeasureText(say, Font).Width; Controls.Add(new InfoDot(info) { Location = new Point(one < w ? side + one - S(2) : wide - side - S(22), S(48)) }); }
            band = new Panel { BackColor = Look.Page, Height = S(60), Dock = DockStyle.Bottom }; Controls.Add(band); Controls.Add(body); ClientSize = new Size(wide, S(200));
        }
        public int Room { get { return wide - 2 * side; } }
        public T Add<T>(T row) where T : Control { row.Width = Room; row.Left = side; rows.Add(row); body.Controls.Add(row); row.SizeChanged += (s, a) => { if (!arranging && IsHandleCreated) Arrange(true); }; return row; }
        // several things side by side as one row
        public Panel Line(params Control[] items) { var p = new Panel { BackColor = Look.Page, Height = S(44) }; var x = 0; foreach (var c in items) { c.Location = new Point(x, c is LinkLabel ? S(7) : 0); p.Controls.Add(c); x += c.Width + S(8); } return Add(p); }
        public Button Do(string text, Action click, bool main = false) { var b = new Button { Text = text, Font = Font, Height = S(32), Width = Math.Max(S(84), TextRenderer.MeasureText(text, Font).Width + S(28)) }; Look.Dress(b, main); if (click != null) b.Click += (s, a) => click(); return b; }
        public void Shown_(Control row, bool on) { if (on) off.Remove(row); else off.Add(row); }
        public bool IsOn(Control row) { return !off.Contains(row); }
        // buttons from the right; the last one closes
        public void Buttons(string say, params Button[] right)
        {
            var x = wide - side; foreach (var b in right.Reverse()) { b.Location = new Point(x -= b.Width, S(12)); x -= S(8); band.Controls.Add(b); }
            bandSay = new Label { Text = say ?? "", UseMnemonic = false, AutoSize = false, ForeColor = Ui.Grey, BackColor = Look.Page, Font = Look.F(9f), TextAlign = ContentAlignment.MiddleLeft, Bounds = new Rectangle(side - S(3), S(4), Math.Max(S(20), x - side), S(48)) }; band.Controls.Add(bandSay);
        }
        public void Tell(string text, bool bad = false) { if (bandSay == null) return; bandSay.Text = text; bandSay.ForeColor = bad ? Ui.Red : Ui.Grey; }
        public Button Close_(string text = "Close") { var b = Do(text, null); b.DialogResult = DialogResult.Cancel; CancelButton = b; return b; }
        public void Arrange(bool move = false)
        {
            if (arranging) return; arranging = true; SuspendLayout(); body.SuspendLayout(); var head = about.Bottom + (about.Text.Length > 0 ? S(12) : S(2)); var up = body.AutoScroll ? body.AutoScrollPosition.Y : 0; var y = 0; Setting last = null; var first = true;
            foreach (var r in rows) { var on = !off.Contains(r); r.Visible = on; if (!on) continue; var s = r as Setting; if (s != null) { s.First = last == null; last = s; s.Invalidate(); } else last = null; if (r is Part && !first) y += S(8); r.Top = y + up; y += r.Height + (r is ChoiceCard ? S(8) : 0); first = false; }
            // (a window never gets taller than the screen: then its rows scroll, its buttons stay)
            var chrome = Height - ClientSize.Height; var most = Screen.FromControl(this).WorkingArea.Height - chrome - S(16); var to = Math.Min(most, head + y + S(14) + band.Height); var from = ClientSize.Height; var scroll = head + y + S(14) + band.Height > most; if (body.AutoScroll != scroll) { body.AutoScroll = scroll; if (scroll) body.AutoScrollMargin = new Size(0, S(10)); }
            body.Bounds = new Rectangle(0, head, wide, to - head - band.Height); body.ResumeLayout(); ResumeLayout(); arranging = false;
            if (!move || !Visible || Motion.Off) { Motion.Stop(this, "tall"); ClientSize = new Size(wide, to); return; }
            Motion.Go(this, "tall", Motion.Normal, t => ClientSize = new Size(wide, from + (int)Math.Round((to - from) * t)));
        }
        public DialogResult Open(IWin32Window owner) { foreach (var l in Look.All(this).OfType<LinkLabel>()) Look.Link(l); Arrange(); return ShowDialog(owner); }
    }
}
