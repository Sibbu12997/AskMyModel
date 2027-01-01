// Ask My Model Server Panel - the frame of the window (1.7.0, the owner, 31 Dec 2026: "a Teams-like clean interface without clutter; scalable,
// adaptive, expandable, collapsible"): a slim bar of icons, a list beside it, one thing at a time in the middle, and what was clicked on the
// right with its buttons. Rows say, the right side acts: no links and no boxes in the page. The edges can be dragged and folded.
// What a row says and may do still comes from CardRow (ServerWindow.Render), so a viewer is never offered an admin's action.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    // a titled group of rows; CardRow.Head starts a new group, CardRow.Note is what its sign explains
    public sealed class Rows
    {
        public string Title = "", Note = ""; internal List<CardRow> rows = new List<CardRow>(); public bool Folded;
        public Rows Set(string title, IEnumerable<CardRow> r)
        {
            Title = Wording.Plain(title); rows = r.Where(x => x != null).Select(x => { x.Left = Wording.Plain(x.Left, false); x.Right = Wording.Plain(x.Right, false); return x; }).ToList(); return this;
        }
        public List<Rows> Parts()
        {
            var all = new List<Rows>(); var now = new Rows { Title = Title, Folded = Folded };
            foreach (var r in rows)
                if (r.Kind == RowKind.Head) { if (now.rows.Count > 0) all.Add(now); now = new Rows { Title = r.Left, Folded = Folded }; }
                else if (r.Kind == RowKind.Note) now.Note += (now.Note.Length > 0 ? Environment.NewLine + Environment.NewLine : "") + r.Left;
                else now.rows.Add(r);
            if (now.rows.Count > 0 || all.Count == 0) all.Add(now); return all;
        }
        // the group of that name; the whole when there is none (nothing was read yet: it says so)
        public List<Rows> Part(string title) { var p = Parts(); var one = p.FirstOrDefault(x => x.Title == title); return one == null ? p : new List<Rows> { one }; }
    }

    // something the panel can do: in the page's button, its Actions menu and the search
    public sealed class Do
    {
        public string Icon, Text, Detail; public Action Run; public bool Admin = true, Main, NoServer; public Func<bool> Shown;
        public Do(string icon, string text, string detail, Action run) { Icon = icon; Text = text; Detail = detail; Run = run; }
    }
    // one entry of the list beside the icons: what it is called, what it shows, what can be done there
    public sealed class Place { public string Name = "", Icon = "", About = ""; public Do[] Acts = new Do[0]; public Func<List<Rows>> Show; public Control Below; }

    // ---------------------------------------------------------------- the bar of icons
    public sealed class Rail : Drawn
    {
        public sealed class One { public string Icon = "", Name = "", Tip = ""; public Action Act; public int Count; }
        readonly List<One> top = new List<One>(); One foot; int open; float at = -1; readonly Font f = Look.F(8.25f), strong = Look.F(8.25f, true), tiny = Look.F(7.5f, true);
        public Rail() { BackColor = Look.Rail; Dock = DockStyle.Left; Width = S(76); AccessibleName = "Areas"; }
        public void Set(IEnumerable<One> l, One below) { top.AddRange(l); foot = below; }
        public int Open { set { open = value; float from = at < 0 ? value : at, to = value; Motion.Go(this, "mark", Motion.Normal, t => { at = from + (to - from) * t; Invalidate(); }); AccessibleDescription = top[value].Name + " is open"; } }
        public void Count(int i, int n) { if (top[i].Count == n) return; top[i].Count = n; Invalidate(); }
        // (a low window: the entries move together, none is lost)
        int Tall { get { return Math.Max(S(44), Math.Min(S(60), (Height - S(16)) / (top.Count + 1))); } }
        void Entry(Graphics g, One o, int y, bool on)
        {
            var r = new Rectangle(0, y, Width, Tall); var hot = Hits.IsOver(r); var c = on || hot ? Look.Navy : Ui.Grey; var h = S(18) + S(4) + S(14); var t = y + (Tall - h) / 2;
            Ico.Draw(g, o.Icon, S(19f), new Rectangle(0, t, Width, S(20)), c); Look.Text(g, o.Name, on ? strong : f, new Rectangle(-S(4), t + S(22), Width + S(8), S(16)), c, TextFormatFlags.HorizontalCenter);
            if (o.Count > 0) { var b = new Rectangle(Width / 2 + S(4), t - S(5), S(16), S(16)); using (var br = new SolidBrush(Ui.Red)) g.FillEllipse(br, b); Look.Text(g, o.Count > 9 ? "9" : o.Count.ToString(), tiny, b, Color.White, TextFormatFlags.HorizontalCenter); }
            Hits.Add(r, new RowLink { Text = o.Name + (o.Count > 0 ? ", " + o.Count + (o.Count == 1 ? " open item" : " open items") : ""), Tip = o.Tip, Act = o.Act });
        }
        protected override void Paint_(Graphics g)
        {
            for (var i = 0; i < top.Count; i++) Entry(g, top[i], S(8) + i * Tall, i == open);
            Look.Fill(g, new Rectangle(-S(2), S(8) + (int)(Math.Max(0, at) * Tall) + S(12), S(5), Tall - S(24)), S(2), Look.Gold); if (foot != null) Entry(g, foot, Math.Max(S(8) + top.Count * Tall, Height - Tall - S(6)), false);
        }
    }

    // ---------------------------------------------------------------- the list beside it: the servers, or the parts of an area
    public sealed class Side : Drawn
    {
        public sealed class One { public string Icon, Name = "", Sub = "", Tip = ""; public Color? Light; public bool On; public Action Act; }
        string title = ""; List<One> items = new List<One>(); RowLink plus, fold; readonly Font head = Look.F(13f, true), f = Look.F(9.75f), strong = Look.F(9.75f, true), sub = Look.F(8.5f);
        public Side() { BackColor = Look.Side; }
        int Tall { get { return items.Any(x => x.Sub.Length > 0) ? S(54) : S(42); } }
        public int Need { get { return S(64) + items.Count * (Tall + S(2)) + S(12); } }
        public void Set(string t, IEnumerable<One> l, RowLink add, RowLink away) { title = t; items = l.ToList(); plus = add; fold = away; AccessibleName = t; AccessibleDescription = string.Join("; ", items.Where(x => x.On).Select(x => x.Name + " is open")); Invalidate(); }
        protected override void Paint_(Graphics g)
        {
            var right = Width - S(10);
            foreach (var b in new[] { fold, plus }) if (b != null)
            {
                var r = new Rectangle(right -= S(32), S(13), S(32), S(32)); if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.SideHot); Ico.Draw(g, b == plus ? Ico.Add : Ico.Panel, S(15f), r, Hits.IsOver(r) ? Look.Navy : Ui.Grey); Hits.Add(r, b); right -= S(2);
            }
            Look.Text(g, title, head, new Rectangle(S(14), S(12), right - S(14), S(34)), Ui.Ink); var y = S(60);
            foreach (var o in items)
            {
                var r = new Rectangle(S(8), y, Width - S(17), Tall); var hot = Hits.IsOver(r); if (o.On) Look.Box(g, r, S(6), Color.White, Look.Edge2); else if (hot) Look.Fill(g, r, S(6), Look.SideHot);
                var x = r.X + S(12); if (o.Icon == null) { Look.Face(g, new Rectangle(x, y + (Tall - S(34)) / 2, S(34), S(34)), o.Name, o.Light, o.On ? Color.White : hot ? Look.SideHot : Look.Side); x += S(46); } else { Ico.Draw(g, o.Icon, S(16f), new Rectangle(x, y, S(20), Tall), o.On ? Look.Navy : Ui.Grey); x += S(32); }
                var w = r.Right - x - S(8); if (o.Sub.Length == 0) Look.Text(g, o.Name, o.On ? strong : f, new Rectangle(x, y, w, Tall - 1), Ui.Ink);
                else { Look.Text(g, o.Name, o.On ? strong : f, new Rectangle(x, y + S(7), w, S(21)), Ui.Ink); Look.Text(g, o.Sub, sub, new Rectangle(x, y + S(27), w, S(18)), Ui.Grey); }
                Hits.Add(r, new RowLink { Text = o.Name + (o.Sub.Length > 0 ? ", " + o.Sub : ""), Tip = o.Tip, Act = o.Act }); y += Tall + S(2);
            }
        }
    }

    // ---------------------------------------------------------------- the rows of a page, in groups that open and close
    public sealed class RowsView : Drawn
    {
        List<Rows> groups = new List<Rows>(); public string Open = ""; public Action<string, string, CardRow> Pick; public Action<string> Fold; public Func<Rows, bool> Closed = g => g.Folded; public Action<Rectangle> Seen;
        readonly Font f = Look.F(9.75f), head = Look.F(9.25f, true);
        public static string Key(Rows g, CardRow r) { return g.Title + "|" + r.Left.Trim(); }
        public void Set(List<Rows> l, string name)
        {
            Hits.Clear();   // (what was drawn before is not there any more, also when this lies out of sight and is not painted now)
            groups = l; AccessibleName = name; TabStop = l.Count > 1 || l.Any(g => g.Note.Length > 0 || g.rows.Any(Opens));
            AccessibleDescription = string.Join("; ", l.Where(g => !Shut(g)).SelectMany(g => g.rows).Select(r => (r.Left.Trim() + " " + r.Right).Trim())); Invalidate();
        }
        bool Heads { get { return groups.Count > 1; } }
        bool Shut(Rows g) { return Heads && Closed(g); }
        static bool Opens(CardRow r) { return r.Links.Count > 0 || r.Facts.Count > 0; }
        int H(CardRow r, int w) { return r.Kind == RowKind.Wrap ? Look.WrapHeight(r.Left.Trim(), f, w - S(28)) + S(16) : S(44); }
        public int Need(int w) { return groups.Sum(g => (Heads ? S(42) : 0) + (Shut(g) ? 0 : g.rows.Sum(r => H(r, w)) + (!Heads && g.Note.Length > 0 ? S(38) : 0) + S(12))) + S(4); }
        protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (e.Handled && Seen != null && Hits.On.Count > 0) Seen(Hits.On[Hits.Framed].Item1); }
        protected override void Paint_(Graphics g)
        {
            var y = 0; var some = groups.Any(g_ => g_.rows.Any(Opens));   // (the values stand under each other)
            foreach (var gr in groups)
            {
                var shut = Shut(gr); var gg = gr;
                if (Heads)
                {
                    var r = new Rectangle(0, y + S(4), Width - 1, S(34)); if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.Side); Ico.Draw(g, shut ? Ico.Go : Ico.Down, S(10f), new Rectangle(S(10), r.Y, S(16), r.Height), Ui.Grey);
                    Look.Text(g, gr.Title, head, new Rectangle(S(32), r.Y, Width - S(80), r.Height), Ui.Grey);
                    if (gr.Note.Length > 0) Sign(g, gg, new Rectangle(Width - S(38), r.Y, S(30), r.Height));
                    Hits.Add(new Rectangle(0, r.Y, Width - S(40), r.Height), new RowLink { Text = gr.Title + (shut ? ", closed" : ", open"), Tip = shut ? "Open this group" : "Close this group", Quiet = true, Act = () => { if (Fold != null) Fold(gg.Title); } }); y += S(42);
                }
                if (shut) continue;
                foreach (var row in gr.rows)
                {
                    var r = row; var h = H(r, Width); var box = new Rectangle(0, y, Width - 1, h - S(2)); var opens = Opens(r); var on = opens && Open == Key(gr, r); var hot = opens && Hits.IsOver(box);
                    if (on || hot) Look.Fill(g, box, S(6), on ? Look.BlueSoft : Look.Side);
                    var x = S(14) + (r.Left.StartsWith("  ", StringComparison.Ordinal) ? S(18) : 0); if (r.Icon != null) { Ico.Draw(g, r.Icon, S(17f), new Rectangle(x, y, S(22), box.Height), on ? Look.Navy : Ui.Grey); x += S(36); }
                    if (r.Face) { Look.Face(g, new Rectangle(x, y + (box.Height - S(30)) / 2, S(30), S(30)), r.Left.Trim(), null, Color.White); x += S(42); }
                    if (r.Kind == RowKind.Wrap) { Look.Wrap(g, r.Left.Trim(), f, new Rectangle(x, y + S(6), Width - x - S(12), h - S(8)), Ui.Grey); y += h; continue; }
                    var right = Width - S(14); if (opens) { if (hot || on) Ico.Draw(g, Ico.Go, S(10f), new Rectangle(right - S(10), y, S(12), box.Height), Ui.Grey); } if (some) right -= S(20);
                    if (r.Kind == RowKind.Bar && Width > S(420)) { var t = new Rectangle(right - S(96), y + box.Height / 2 - S(3), S(96), S(6)); Look.Fill(g, t, S(3), Ui.Track); Two(g, t, r.Fill, r.Own, r.Color); right -= S(110); }
                    var lw = Look.Long(r.Left.Trim(), f); var vw = Look.Long(r.Right, f); var room = right - x - S(20); var cut = lw + vw > room; if (cut) { vw = Math.Min(vw, Math.Max(room / 2, room - lw)); lw = room - vw; }
                    Look.Text(g, r.Left.Trim(), f, new Rectangle(x, y, lw + S(2), box.Height), Ui.Ink); var vx = right - vw; Look.Text(g, r.Right, f, new Rectangle(vx, y, vw + S(2), box.Height), r.Kind == RowKind.Pill && r.Level != Level.Ok ? Ui.Of(r.Level) : Ui.Grey);
                    if (r.Right.Length > 0 && (r.Kind == RowKind.Dot || r.Kind == RowKind.Pill)) using (var b = new SolidBrush(r.Kind == RowKind.Dot ? r.Color : Ui.Of(r.Level))) g.FillEllipse(b, vx - S(13), y + box.Height / 2 - S(4), S(8), S(8));
                    if (opens) Hits.Add(box, new RowLink { Text = (r.Left.Trim() + ", " + r.Right).TrimEnd(',', ' '), Tip = cut ? r.Left.Trim() + ": " + r.Right : "Details" + (r.Links.Count > 0 ? ": " + string.Join(", ", r.Links.Select(l => l.Text)) : ""), Quiet = !cut, Act = () => { if (Pick != null) Pick(Key(gg, r), "", r); } });
                    y += h;
                }
                if (!Heads && gr.Note.Length > 0) { var r = new Rectangle(0, y + S(4), Math.Min(Width - 1, S(190)), S(32)); if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.Side); Ico.Draw(g, Ico.Info, S(14f), new Rectangle(S(14), r.Y, S(18), r.Height), Ui.Blue); Look.Text(g, "Learn more", f, new Rectangle(S(38), r.Y, r.Width - S(40), r.Height), Ui.Blue); About(r, gg); y += S(38); }
                y += S(12);
            }
        }
        internal static void Two(Graphics g, Rectangle t, double all, double own, Color c)
        {
            Func<double, int> wide = v => double.IsNaN(v) || v <= 0 ? 0 : Math.Max(t.Height, (int)(t.Width * Math.Min(1, v))); int a = wide(all), o = Math.Min(wide(own), Math.Max(a, wide(own))); if (a > 0) Look.Fill(g, new Rectangle(t.X, t.Y, a, t.Height), t.Height / 2, c); if (o > 0) Look.Fill(g, new Rectangle(t.X, t.Y, o, t.Height), t.Height / 2, Look.Gold);
        }
        void Sign(Graphics g, Rows gr, Rectangle r)
        {
            Ico.Draw(g, Ico.Info, S(14f), r, Hits.IsOver(r) ? Ui.Blue : Look.EdgeHot); About(r, gr);
        }
        void About(Rectangle r, Rows gr)
        {
            Hits.Add(r, new RowLink { Text = "About " + gr.Title, Tip = "Learn more", Act = () => { if (Pick != null) Pick(gr.Title + "|?", gr.Note, new CardRow { Kind = RowKind.Value, Left = gr.Title }); } });
        }
        public CardRow Find(string key) { return groups.SelectMany(g => g.rows.Select(r => Tuple.Create(Key(g, r), r))).Where(x => x.Item1 == key).Select(x => x.Item2).FirstOrDefault(); }
        public string NoteOf(string key) { var g = groups.FirstOrDefault(x => x.Title + "|?" == key); return g == null ? null : g.Note; }
    }

    // ---------------------------------------------------------------- the right side: what was clicked, and what can be done with it
    public sealed class Info : Panel
    {
        readonly Button close = new Button { Size = S(34, 34), AccessibleName = "Close the details" }; readonly Label title = new Label { Font = Look.F(12f, true), ForeColor = Ui.Ink, UseMnemonic = false, AutoSize = false };
        readonly List<Control> parts = new List<Control>(); List<RowLink> acts = new List<RowLink>(); string said, shape; readonly ToolTip tips = Look.Tips(400); double fill = double.NaN, own = double.NaN; Color tint; int barY; Dictionary<string, Tuple<double, Color>> shares = new Dictionary<string, Tuple<double, Color>>(); readonly List<Tuple<int, double, Color>> bars = new List<Tuple<int, double, Color>>(); public string Key = "";
        public Action Close;
        public Info() { BackColor = Look.Page; AutoScroll = true; DoubleBuffered = true; Look.Dress(close, false, Ico.Close); close.Click += (s, a) => { if (Close != null) Close(); }; Controls.Add(title); Controls.Add(close); }
        Label Words(string t, bool small, Color c) { return new Label { Text = t, UseMnemonic = false, AutoSize = false, Font = Look.F(small ? 8.75f : 10f), ForeColor = c, Tag = small ? "s" : null }; }
        static Color Main_(CardRow r) { return r.Kind == RowKind.Pill && r.Level != Level.Ok ? Ui.Of(r.Level) : Ui.Ink; }
        public void Set(string key, CardRow r, string note)
        {
            // (the same as before, read again by Live: nothing moves and the keyboard stays where it is; the buttons do what is right now)
            var now = key + "\n" + r.Right + "\n" + note + "\n" + r.Fill + "\n" + r.Own + "\n" + string.Join("\n", r.Facts.Select(x => x.Item1 + "=" + x.Item2 + (r.Shares.ContainsKey(x.Item1) ? r.Shares[x.Item1].Item1 + "" : ""))) + "\n" + string.Join("\n", r.Links.Select(x => x.Text)); acts = r.Links; if (now == said) return; said = now;
            // (only values changed: the words are said anew where they stand, the focus and the place stay)
            var form = key + "\n" + (r.Right.Length > 0) + "\n" + note + "\n" + r.Kind + "\n" + string.Join("\n", r.Facts.Select(x => x.Item1)) + "\n" + string.Join("\n", r.Links.Select(x => x.Text)); fill = r.Kind == RowKind.Bar ? r.Fill : double.NaN; own = r.Own; tint = r.Color; shares = r.Shares;
            if (form == shape) { var i = 0; if (r.Right.Length > 0) { parts[i].Text = r.Right; parts[i++].ForeColor = Main_(r); } if (!string.IsNullOrEmpty(note)) i++; foreach (var x in r.Facts) { i++; if (x.Item2 != CardRow.Title) parts[i++].Text = x.Item2; } Lay(); return; }
            shape = form; Key = key;
            SuspendLayout(); tips.RemoveAll(); foreach (var c in parts) { Controls.Remove(c); c.Dispose(); } parts.Clear(); AutoScrollPosition = Point.Empty; title.Text = r.Left.Trim(); AccessibleName = title.Text;
            if (r.Right.Length > 0) parts.Add(Words(r.Right, false, Main_(r))); if (!string.IsNullOrEmpty(note)) parts.Add(Words(note, false, Ui.Grey));
            foreach (var x in r.Facts) { if (x.Item2 == CardRow.Title) { var t = Words(x.Item1, false, Ui.Ink); t.Font = Look.F(10f, true); t.Tag = "t"; parts.Add(t); continue; } parts.Add(Words(x.Item1, true, Ui.Grey)); var v = Words(x.Item2, false, Ui.Ink); v.AccessibleDescription = x.Item1; parts.Add(v); }
            for (var i = 0; i < acts.Count; i++)
            {
                var k = i; var b = new Button { Text = acts[i].Text, Height = S(36), AccessibleDescription = acts[i].Tip }; Look.Dress(b, i == 0 && r.Kind == RowKind.Pill && r.Level != Level.Ok || i == 0 && r.Kind == RowKind.Dot && r.Color == Ui.Red);
                b.Click += (s, a) => { if (k < acts.Count && acts[k].Act != null) acts[k].Act(); }; if (acts[i].Tip.Length > 0) tips.SetToolTip(b, acts[i].Tip); parts.Add(b);
            }
            Controls.AddRange(parts.ToArray()); var tab = 0; close.TabIndex = 99; foreach (var c in parts) c.TabIndex = tab++; ResumeLayout(); Lay();
        }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }
        void Lay()
        {
            var up = AutoScrollPosition.Y; var x = S(22); var w = ClientSize.Width - S(44); if (w < S(80)) return; close.Location = new Point(ClientSize.Width - S(46), S(12) + up);
            title.Bounds = new Rectangle(x - S(3), S(18) + up, w - S(30), Math.Max(S(24), Look.WrapHeight(title.Text, title.Font, w - S(36)))); var y = title.Height + S(30); var first = true; barY = 0; Control before = null; bars.Clear();
            foreach (var c in parts)
            {
                if (c is Button) { y += before is Button ? S(8) : S(16); c.Bounds = new Rectangle(x, y + up, w, S(36)); y += S(36); }
                else { var small = c.Tag != null; if (small) y += before is Button ? S(4) : "t".Equals(c.Tag) ? S(26) : S(12); var h = Look.WrapHeight(c.Text, c.Font, w) + S(2); c.Bounds = new Rectangle(x - S(3), y + up, w + S(6), h); y += h; Tuple<double, Color> sh; if (c.AccessibleDescription != null && shares.TryGetValue(c.AccessibleDescription, out sh)) { bars.Add(Tuple.Create(y + S(4), sh.Item1, sh.Item2)); y += S(12); } }
                if (first && !double.IsNaN(fill)) { barY = y + S(8); y += S(22); } first = false; before = c;
            }
            AutoScrollMinSize = new Size(0, y + S(20)); Invalidate();
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e); var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; foreach (var b in bars) { var t = new Rectangle(S(22), b.Item1 + AutoScrollPosition.Y, ClientSize.Width - S(44), S(6)); Look.Fill(g, t, S(3), Ui.Track); RowsView.Two(g, t, b.Item2, double.NaN, b.Item3); }
            if (barY == 0) return; var r = new Rectangle(S(22), barY + AutoScrollPosition.Y, ClientSize.Width - S(44), S(10)); Look.Fill(g, r, S(5), ServerUse.Free); RowsView.Two(g, r, fill, own, tint);
        }
    }

    // ---------------------------------------------------------------- an edge that can be dragged, or moved with the arrows; a double click: as at first
    public sealed class Grip : Control
    {
        int from; bool held, over; public Action<int> Move_; public Action Done, Reset;
        public Grip(string name) { Width = S(7); Cursor = Cursors.VSplit; TabStop = true; AccessibleName = name; AccessibleRole = AccessibleRole.Grip; AccessibleDescription = "Left and right arrow change the width"; SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.Selectable, true); }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); over = true; Invalidate(); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); over = false; Invalidate(); }
        protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); if (e.Button != MouseButtons.Left) return; held = true; from = Cursor.Position.X; Capture = true; }
        protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); if (!held) return; var d = Cursor.Position.X - from; if (d == 0) return; from += d; if (Move_ != null) Move_(d); }
        protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); if (!held) return; held = false; Capture = false; if (Done != null) Done(); Invalidate(); }
        protected override void OnDoubleClick(EventArgs e) { base.OnDoubleClick(e); if (Reset != null) Reset(); }
        protected override bool IsInputKey(Keys k) { return k == Keys.Left || k == Keys.Right || base.IsInputKey(k); }
        protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (e.KeyCode != Keys.Left && e.KeyCode != Keys.Right) return; e.Handled = true; if (Move_ != null) Move_(e.KeyCode == Keys.Left ? -S(16) : S(16)); if (Done != null) Done(); }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
        protected override void OnPaint(PaintEventArgs e) { e.Graphics.Clear(Look.Page); var on = held || over || Focused && Hands.Keyboard; using (var b = new SolidBrush(on ? Ui.Blue : Ui.Line)) e.Graphics.FillRectangle(b, on ? Width / 2 - S(1) : Dock == DockStyle.Left ? 0 : Width - 1, 0, on ? S(2) : 1, Height); }
    }

    // ---------------------------------------------------------------- the search at the top: every page, action and server by its words
    public sealed class Find : Panel
    {
        public sealed class One { public string Name = "", Where = ""; public Action Go; }
        sealed class Found : Drawn
        {
            public List<One> Items = new List<One>(); public Action<One> Chosen; readonly Font f = Look.F(9.75f), sub = Look.F(8.75f);
            public Found() { BackColor = Color.White; Visible = false; AccessibleName = "Found"; }
            public int Need { get { return S(12) + Math.Max(1, Items.Count) * S(38); } }
            protected override void Paint_(Graphics g)
            {
                using (var p = new Pen(Look.Edge)) g.DrawRectangle(p, 0, 0, Width - 1, Height - 1); if (Items.Count == 0) { Look.Text(g, "Nothing found. Try another word.", f, new Rectangle(S(16), S(6), Width - S(32), S(38)), Ui.Grey); return; }
                for (var i = 0; i < Items.Count; i++)
                {
                    var o = Items[i]; var r = new Rectangle(S(6), S(6) + i * S(38), Width - S(13), S(36)); if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.Side); var ww = Math.Min(r.Width / 2, TextRenderer.MeasureText(g, o.Where, sub).Width + S(4));
                    Look.Text(g, o.Name, f, new Rectangle(r.X + S(10), r.Y, r.Width - ww - S(26), r.Height), Ui.Ink); Look.Text(g, o.Where, sub, new Rectangle(r.Right - ww - S(8), r.Y, ww, r.Height), Ui.Grey, TextFormatFlags.Right); Hits.Add(r, new RowLink { Text = o.Name + ", " + o.Where, Act = () => Chosen(o) });
                }
            }
        }
        readonly TextBox box = new TextBox { BorderStyle = BorderStyle.None, BackColor = Fill, ForeColor = Ui.Ink, Font = Look.F(9.75f), AccessibleName = "Find a page or an action" }; readonly Found found = new Found(); static readonly Color Fill = Color.FromArgb(223, 230, 241);
        public Func<IEnumerable<One>> All; const string Hint = "Search (Ctrl+E)";
        public Find()
        {
            BackColor = Look.Navy; DoubleBuffered = true; Height = S(32); Controls.Add(box); Cursor = Cursors.IBeam; Click += (s, a) => box.Focus(); found.Chosen = o => { Away(); o.Go(); };
            box.TextChanged += (s, a) => Look_(); box.GotFocus += (s, a) => Invalidate(); box.LostFocus += (s, a) => { Invalidate(); if (IsHandleCreated) BeginInvoke((Action)(() => { if (!box.Focused && !found.Focused) Shut(); })); }; found.LostFocus += (s, a) => { if (IsHandleCreated) BeginInvoke((Action)(() => { if (!box.Focused && !found.Focused) Shut(); })); };
            box.KeyDown += (s, a) => { if (a.KeyCode == Keys.Enter && found.Visible && found.Items.Count > 0) { a.SuppressKeyPress = true; found.Chosen(found.Items[0]); } else if (a.KeyCode == Keys.Down && found.Visible && found.Items.Count > 0) { a.SuppressKeyPress = true; Hands.Keyboard = true; found.Focus(); found.Invalidate(); } };
        }
        public bool Open { get { return found.Visible; } }
        public void Start() { box.Focus(); box.SelectAll(); }
        public void Away() { box.Text = ""; Shut(); }
        void Shut() { found.Visible = false; }
        // (words in any order: "log engine" finds the AI engine's log)
        public static List<One> Match(IEnumerable<One> all, string typed) { var w = typed.ToLowerInvariant().Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries); return all.Where(o => { var t = (o.Name + " " + o.Where).ToLowerInvariant(); return w.All(t.Contains); }).OrderBy(o => w.All(o.Name.ToLowerInvariant().Contains) ? 0 : 1).GroupBy(o => o.Name + "|" + o.Where).Select(x => x.First()).Take(9).ToList(); }
        void Look_()
        {
            Invalidate(); var t = box.Text.Trim(); var f = FindForm(); if (t.Length == 0 || f == null || All == null) { Shut(); return; } found.Items = Match(All(), t);
            if (found.Parent != f) f.Controls.Add(found); Place(f); found.Visible = true; found.BringToFront(); found.Invalidate();
            found.AccessibleDescription = found.Items.Count == 0 ? "Nothing found" : found.Items.Count + " found; the first is " + found.Items[0].Name; ((Control.ControlAccessibleObject)found.AccessibilityObject).NotifyClients(AccessibleEvents.SystemAlert);
        }
        void Place(Form f) { var at = f.PointToClient(PointToScreen(new Point(0, Height + S(4)))); found.Bounds = new Rectangle(at.X, at.Y, Width, Math.Max(S(40), Math.Min(found.Need, f.ClientSize.Height - at.Y - S(8)))); }
        // (the window gets another size while the list is open)
        void Along() { var f = FindForm(); if (found.Visible && f != null) Place(f); }
        protected override void OnLocationChanged(EventArgs e) { base.OnLocationChanged(e); Along(); }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Along(); box.Bounds = new Rectangle(S(36), (Height - box.PreferredHeight) / 2, Math.Max(10, Width - S(46)), box.PreferredHeight); Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.Clear(Look.Navy); g.SmoothingMode = SmoothingMode.AntiAlias; Look.Box(g, new Rectangle(0, 0, Width - 1, Height - 1), S(6), Fill, box.Focused ? Look.Gold : Fill, box.Focused ? S(1.8f) : 1f); Ico.Draw(g, Ico.Search, S(14f), new Rectangle(S(8), 0, S(22), Height), Ui.Grey);
            if (box.Text.Length > 0 || box.Focused) { if (!box.Visible) box.Visible = true; } SetCue();
        }
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, string l);
        bool cued; void SetCue() { if (cued || !box.IsHandleCreated) return; cued = true; SendMessage(box.Handle, 0x1501, (IntPtr)1, Hint); }
    }

    // ---------------------------------------------------------------- the bell: what needs attention on this server, and what was done last
    public sealed class Bell : Drawn
    {
        public sealed class One { public string Icon = "", Text = "", Sub = "", Do = ""; public Color Color; public Action Act; }
        public sealed class Part { public string Title = "", None = "", Rest = ""; public List<One> Items = new List<One>(); public Action More; }
        sealed class Sheet_ : Drawn
        {
            public List<Part> Parts = new List<Part>(); public Action<Action> Go; public Action<Rectangle> Seen; readonly Font f = Look.F(9.75f), sub = Look.F(8.75f), head = Look.F(12f, true), part = Look.F(9.25f, true);
            public Sheet_() { BackColor = Color.White; AccessibleName = "Notifications"; }
            protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (e.Handled && Hits.On.Count > 0) Seen(Hits.On[Hits.Framed].Item1); }
            int Words(One o, int w) { return Look.WrapHeight(o.Text, f, w - S(66)); }
            int H(One o, int w) { return S(11) + Words(o, w) + (o.Sub.Length > 0 ? S(20) : 0) + (o.Do.Length > 0 ? S(24) : 0) + S(9); }
            public int Need(int w) { return S(46) + Parts.Sum(p => S(34) + (p.Items.Count == 0 ? S(38) : p.Items.Sum(o => H(o, w))) + (p.Rest.Length > 0 ? S(34) : 0) + S(8)); }
            protected override void Paint_(Graphics g)
            {
                Look.Text(g, "Notifications", head, new Rectangle(S(17), S(10), Width - S(40), S(32)), Ui.Ink); var y = S(46);
                foreach (var p in Parts)
                {
                    if (p != Parts[0]) Look.Rule(g, S(18), y, Width - S(36)); Look.Text(g, p.Title, part, new Rectangle(S(18), y + S(4), Width - S(36), S(26)), Ui.Grey); y += S(34);
                    if (p.Items.Count == 0) { Look.Text(g, p.None, f, new Rectangle(S(20), y, Width - S(40), S(32)), Ui.Grey); y += S(38); }
                    foreach (var o in p.Items)
                    {
                        var h = H(o, Width); var r = new Rectangle(S(8), y, Width - S(17), h - S(2)); var one = o; if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.Side); Ico.Draw(g, o.Icon, S(16f), new Rectangle(S(18), y + S(10), S(20), S(20)), o.Color); var th = Words(o, Width);
                        Look.Wrap(g, o.Text, f, new Rectangle(S(48), y + S(10), Width - S(66), th + S(2)), Ui.Ink); var t = y + S(12) + th; if (o.Sub.Length > 0) { Look.Text(g, o.Sub, sub, new Rectangle(S(48), t, Width - S(66), S(18)), Ui.Grey); t += S(20); } if (o.Do.Length > 0) Look.Text(g, o.Do, sub, new Rectangle(S(48), t, Width - S(66), S(20)), Ui.Blue);
                        Hits.Add(r, new RowLink { Text = o.Text + (o.Do.Length > 0 ? ": " + o.Do : ""), Tip = o.Sub, Act = () => Go(one.Act) }); y += h;
                    }
                    if (p.Rest.Length > 0) { var one = p; var r = new Rectangle(S(8), y, Width - S(17), S(32)); if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.Side); Look.Text(g, p.Rest, f, new Rectangle(S(48), y, Width - S(66), S(32)), Ui.Blue); Hits.Add(r, new RowLink { Text = p.Rest, Act = () => Go(one.More) }); y += S(34); }
                    y += S(8);
                }
            }
        }
        // (its own border and, in a low window, its own bar)
        sealed class Drop_ : Panel { public Drop_() { BackColor = Look.EdgeHot; Visible = false; AccessibleName = "Notifications"; } protected override Point ScrollToControl(Control c) { return DisplayRectangle.Location; } }
        readonly Drop_ drop = new Drop_(); readonly Sheet_ sheet = new Sheet_(); readonly Font tiny = Look.F(7.5f, true); int fresh; Color tint = Ui.Red;
        public Action Asked;   // (it opens: the window says what is in it)
        public Bell()
        {
            Size = S(36, 36); BackColor = Look.Navy; AccessibleName = "Notifications"; drop.Controls.Add(sheet); sheet.Go = a => { Shut(); a(); }; sheet.Seen = r => { if (!drop.AutoScroll) return; var y = sheet.Top + r.Y; if (y < 0) drop.AutoScrollPosition = new Point(0, -drop.AutoScrollPosition.Y + y - S(8)); else if (y + r.Height > drop.ClientSize.Height) drop.AutoScrollPosition = new Point(0, -drop.AutoScrollPosition.Y + y + r.Height - drop.ClientSize.Height + S(8)); };
            LostFocus += (s, a) => Leave_(); sheet.LostFocus += (s, a) => Leave_();
        }
        void Leave_() { if (IsHandleCreated) BeginInvoke((Action)(() => { if (!Focused && !sheet.Focused) Shut(); })); }
        public int Fresh { get { return fresh; } }
        public void Count(int n, Color c) { if (n == fresh && c == tint) return; fresh = n; tint = c; Invalidate(); }
        public bool Open { get { return drop.Visible; } }
        public void Shut() { if (!drop.Visible) return; var had = sheet.Focused; drop.Visible = false; if (had) Focus(); Invalidate(); }
        public void Set(List<Part> l) { sheet.Parts = l; if (Open) Place(); }
        public void Toggle()
        {
            if (Open) { Shut(); return; } var f = FindForm(); if (f == null) return; if (Asked != null) Asked(); if (drop.Parent != f) { f.Controls.Add(drop); f.Resize += (s, a) => { if (Open) Place(); }; } drop.AutoScrollPosition = Point.Empty; drop.Visible = true; Place(); drop.BringToFront(); sheet.Focus(); Invalidate();
        }
        void Place()
        {
            var f = FindForm(); var at = f.PointToClient(PointToScreen(new Point(Width, Height + S(4)))); var w = Math.Min(S(400), f.ClientSize.Width - S(16)); var room = f.ClientSize.Height - at.Y - S(10); var need = sheet.Need(w - 2); var more = need + 2 > room; if (more) need = sheet.Need(w - 2 - SystemInformation.VerticalScrollBarWidth);
            drop.Bounds = new Rectangle(Math.Max(S(8), at.X - w), at.Y, w, Math.Max(S(80), Math.Min(need + 2, room))); if (drop.AutoScroll != more) { sheet.Bounds = new Rectangle(1, 1, w - 2 - SystemInformation.VerticalScrollBarWidth, need); drop.AutoScroll = more; } drop.HorizontalScroll.Maximum = 0; drop.HorizontalScroll.Visible = false; if (more) drop.AutoScroll = true; sheet.Bounds = new Rectangle(1, 1 + (more ? drop.AutoScrollPosition.Y : 0), drop.ClientSize.Width - 2, need); sheet.Invalidate();
        }
        protected override void Paint_(Graphics g)
        {
            var r = new Rectangle(0, 0, Width - 1, Height - 1); if (Open || Hits.IsOver(r)) Look.Fill(g, r, S(6), Color.FromArgb(78, 66, 160)); Ico.Draw(g, Ico.Bell, S(17f), r, Color.White);
            if (fresh > 0) { var b = new Rectangle(Width - S(18), S(1), S(16), S(16)); using (var br = new SolidBrush(tint)) g.FillEllipse(br, b); Look.Text(g, fresh > 9 ? "9" : fresh.ToString(), tiny, b, Color.White, TextFormatFlags.HorizontalCenter); }
            Hits.Add(r, new RowLink { Text = "Notifications" + (fresh > 0 ? ", " + fresh + " new" : ""), Tip = "Alerts and recent activity", Act = Toggle });
        }
    }

    // ---------------------------------------------------------------- a page: what it is, its one button, its Actions, and its rows
    public sealed class PageView : Panel
    {
        readonly Label title = new Label { Font = Look.F(16f, true), ForeColor = Ui.Ink, UseMnemonic = false, AutoSize = false, AutoEllipsis = true }; readonly Button main = new Button { Height = S(36) }, more = new Button { Text = "Actions", Height = S(36), AccessibleRole = AccessibleRole.ButtonDropDown, AccessibleDescription = "What can be done here" };
        public readonly RowsView View = new RowsView(); readonly List<Control> above = new List<Control>(); Place place; public Func<Do, bool> May; public Action<Do> Run; readonly ContextMenuStrip menu = new ContextMenuStrip { ShowImageMargin = false }; Do first;
        public PageView(params Control[] on)
        {
            // (never a bar at the bottom: a page is laid out for the width it has)
            Dock = DockStyle.Fill; HorizontalScroll.Maximum = 0; HorizontalScroll.Visible = false; AutoScroll = true; BackColor = Look.Page; above.AddRange(on); Look.Dress(main, true); Look.Dress(more, false, Ico.Down); Controls.Add(title); foreach (var c in on) Controls.Add(c); Controls.Add(main); Controls.Add(more); Controls.Add(View);
            main.Click += (s, a) => { if (first != null) Run(first); }; more.Click += (s, a) => ShowMenu(); menu.Font = Look.F(9.75f); View.Seen = r => { var y = View.Top + r.Y; if (y < 0) AutoScrollPosition = new Point(0, -AutoScrollPosition.Y + y - S(8)); else if (y + r.Height > ClientSize.Height) AutoScrollPosition = new Point(0, -AutoScrollPosition.Y + y + r.Height - ClientSize.Height + S(8)); };
        }
        // (a page opens at its top; only the keyboard takes it to where it is)
        protected override Point ScrollToControl(Control c) { return Hands.Keyboard ? base.ScrollToControl(c) : DisplayRectangle.Location; }
        public IEnumerable<Do> Acts { get { return place == null ? new Do[0] : place.Acts.Where(May); } }
        void ShowMenu()
        {
            menu.Items.Clear(); foreach (var d in Acts.Where(x => x != first)) { var o = d; menu.Items.Add(new ToolStripMenuItem(o.Text, null, (s, a) => Run(o)) { ToolTipText = o.Detail, Padding = P(4, 5, 12, 5) }); } menu.Show(more, new Point(more.Width - menu.GetPreferredSize(Size.Empty).Width, more.Height + S(2)));
        }
        public void Show(Place p, bool named)
        {
            if (p.Below != null && p.Below.Parent != this) Controls.Add(p.Below); if (place != null && place.Below != null && place.Below != p.Below) place.Below.Visible = false; if (p.Below != null) p.Below.Visible = true; if (place != p) AutoScrollPosition = Point.Empty;
            place = p; title.Text = p.Name; title.Visible = named; View.Set(p.Show == null ? new List<Rows>() : p.Show(), p.Name); View.Visible = p.Show != null; var l = Acts.ToList(); first = l.FirstOrDefault(d => d.Main); main.Visible = first != null; if (first != null) { main.Text = first.Text; main.AccessibleDescription = first.Detail; }
            more.Visible = l.Any(d => d != first); Lay();
        }
        static readonly System.Reflection.MethodInfo getState = typeof(Control).GetMethod("GetState", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
        // (its own setting; "Visible" says false while its page isn't open)
        public static bool IsShown(Control c) { return getState == null ? c.Visible : (bool)getState.Invoke(c, new object[] { 2 }); }
        protected override void OnResize(EventArgs e) { base.OnResize(e); Lay(); }
        public void Lay()
        {
            if (place == null || ClientSize.Width < S(100)) return; var wide = Width; if (Flow(wide, false) > Height) wide -= SystemInformation.VerticalScrollBarWidth; Flow(wide, true); HorizontalScroll.Maximum = 0; HorizontalScroll.Visible = false; Invalidate();
        }
        int Flow(int width, bool move)
        {
            // (a line is never so long that the eye loses its row; a table takes the whole width)
            var side = width < S(560) ? S(16) : S(32); var w = Math.Min(width - 2 * side, place.Below == null ? S(860) : S(1400)); var up = AutoScrollPosition.Y; var y = S(24); Action<Control, int, int, int, int> put = (c, x, t, cw, ch) => { if (move) c.Bounds = new Rectangle(x, t + up, cw, ch); };
            bool a = IsShown(main), b = IsShown(more); var mw = !a ? 0 : Look.Long(main.Text, main.Font) + S(32); var ow = !b ? 0 : S(104); var bw = mw + ow + (a && b ? S(8) : 0); var top = IsShown(title) ? S(36) : 0; var hero = above.Count > 0 && IsShown(above[0]) ? above[0] as Hero : null;
            // (narrow: the buttons go under the words)
            var under = bw > 0 && w - bw < S(300); if (hero != null) top = hero.Tall; if (top == 0 && bw > 0) top = S(36); var ww = under ? w : w - bw - (bw > 0 ? S(16) : 0); if (hero != null) put(hero, side, y, ww, top); else put(title, side - S(3), y, ww, S(36));
            var by = under ? y + top + S(8) : y + (top - S(36)) / 2; var bx = under ? side : side + w - bw; if (a) { put(main, bx, by, mw, S(36)); bx += mw + S(8); } if (b) put(more, bx, by, ow, S(36)); y += top + (under ? S(52) : S(20));
            foreach (var c in above.Skip(1).Where(IsShown)) { var n = c as Notices; var m = c as Numbers; var u = c as ServerUse; var h = n != null ? n.Need(w) : m != null ? m.Need(w) : u != null ? u.Need(w) : c.Height; if (h == 0) continue; put(c, side, y, w, h); y += h + S(20); }
            if (IsShown(View)) { var h = View.Need(w + S(28)); put(View, side - S(14), y, w + S(28), h); y += h; }
            if (place.Below != null) { var h = Math.Max(S(260), Height - y - S(16)); put(place.Below, side, y, w, h); y += h; } return y + S(16);
        }
    }
}
