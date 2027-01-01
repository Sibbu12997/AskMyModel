// Ask My Model Server Panel - how the window moves and answers (1.6.0, 29 Dec 2026, the owner: "proper delay, animation, debouncing,
// each state notification, clean message, proper positioning, like the apps of the big companies").
//   Dpi      sizes on a screen with Windows' scaling above 100%. Up to 125% the words grew and their boxes didn't (cramped, out of line; the
//            owner's PC has 110%); above, Windows stretched the whole window and blurred it. Now everything grows together, and is drawn sharp
//   Motion   one clock for every movement: 83, 167 or 250 ms (Windows' own values), slowing down at the end; none when Windows is set to
//            show no animations, or in a remote session
//   Hands    a double click is one click; the focus ring shows only for people who use the keyboard
//   Debounce waits until the typing stops
//   Toasts   what runs, what is done, at the bottom right; it never takes the keyboard and never covers a question
//   Shade    the window behind a dialog steps back
//   Drop, Frames   the drop-down list and the frame of a text field in the panel's look
// No data and no server logic here.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    public static class Dpi
    {
        static float k;
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        // before the first window: Windows then leaves the drawing to the panel
        public static void Aware() { try { SetProcessDPIAware(); } catch (EntryPointNotFoundException) { } }
        // 1 at 100%, 1.25 at 125%... (a test sets it to see the other sizes)
        public static float K
        {
            get { if (k <= 0) using (var g = Graphics.FromHwnd(IntPtr.Zero)) k = Math.Max(1f, Math.Min(4f, g.DpiX / 96f)); return k; }
            set { k = value; }
        }
        public static int S(int n) { return (int)Math.Round(n * K); }
        public static float S(float n) { return n * K; }
        public static Size S(int w, int h) { return new Size(S(w), S(h)); }
        public static Padding P(int l, int t, int r, int b) { return new Padding(S(l), S(t), S(r), S(b)); }
        public static Rectangle R(int x, int y, int w, int h) { return new Rectangle(S(x), S(y), S(w), S(h)); }
    }

    public static class Motion
    {
        public const int Fast = 83, Normal = 167, Slow = 250;
        // (the tests and the pictures: every movement is at its end at once)
        public static bool Still;
        [DllImport("user32.dll", SetLastError = true)] static extern bool SystemParametersInfo(int a, int b, ref bool v, int f);
        static bool Wanted() { var on = true; try { if (!SystemParametersInfo(0x1042, 0, ref on, 0)) on = true; } catch (EntryPointNotFoundException) { } return on; }   // SPI_GETCLIENTAREAANIMATION
        public static bool Off { get { return Still || SystemInformation.TerminalServerSession || !Wanted(); } }

        sealed class Run { public Control Owner; public string Key; public long Start; public int Ms; public Action<float> Step; public Action Done; }
        static readonly List<Run> runs = new List<Run>(); static Timer clock; static readonly Stopwatch time = Stopwatch.StartNew();
        public static int Running { get { return runs.Count; } }
        public static float Out(float t) { var u = 1 - t; return 1 - u * u * u; }

        // step gets 0..1, already slowed down at the end; a second movement with the same key takes the first one's place
        public static void Go(Control owner, string key, int ms, Action<float> step, Action done = null)
        {
            Stop(owner, key);
            if (Off || ms <= 0 || owner.IsDisposed || !owner.IsHandleCreated) { step(1f); if (done != null) done(); return; }
            runs.Add(new Run { Owner = owner, Key = key, Start = time.ElapsedMilliseconds, Ms = ms, Step = step, Done = done }); step(0f); Wake();
        }
        // until it is stopped: gets the milliseconds since it began (a spinner)
        public static void Loop(Control owner, string key, Action<float> step)
        {
            Stop(owner, key); if (Off || !owner.IsHandleCreated) { step(0f); return; }
            runs.Add(new Run { Owner = owner, Key = key, Start = time.ElapsedMilliseconds, Ms = 0, Step = step }); Wake();
        }
        public static void Stop(Control owner, string key) { runs.RemoveAll(r => r.Owner == owner && r.Key == key); }
        static void Wake() { if (clock == null) { clock = new Timer { Interval = 15 }; clock.Tick += (s, a) => Tick(); } if (!clock.Enabled) clock.Start(); }
        static void Tick()
        {
            var now = time.ElapsedMilliseconds;
            foreach (var r in runs.ToArray())
            {
                if (r.Owner.IsDisposed) { runs.Remove(r); continue; }
                if (!runs.Contains(r)) continue;   // (stopped by another one in this round)
                if (r.Ms == 0) { r.Step(now - r.Start); continue; }
                var t = Math.Min(1f, (now - r.Start) / (float)r.Ms); if (t >= 1f) runs.Remove(r);
                r.Step(Out(t)); if (t >= 1f && r.Done != null) r.Done();
            }
            if (runs.Count == 0) clock.Stop();
        }
        public static Color Mix(Color a, Color b, float t) { t = Math.Max(0, Math.Min(1, t)); return Color.FromArgb((int)(a.A + (b.A - a.A) * t), (int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t)); }
        // the turning ring of something that runs
        public static void Ring(Graphics g, Rectangle r, float ms, Color c, Color track)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias; var w = Math.Max(1.6f, r.Width / 9f); var q = RectangleF.Inflate(r, -w / 2, -w / 2);
            using (var p = new Pen(track, w)) g.DrawEllipse(p, q.X, q.Y, q.Width, q.Height);
            using (var p = new Pen(c, w) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawArc(p, q.X, q.Y, q.Width, q.Height, ms * 0.42f % 360f - 90f, 95f);
        }
    }

    // how far something is on its way between two looks (the mouse is over it: 1, not: 0)
    public sealed class Glow
    {
        readonly Control owner; readonly string key; float to; public float V { get; private set; }
        public Glow(Control c, string k) { owner = c; key = k; }
        public void To(float v, int ms = Motion.Fast) { if (to == v) return; to = v; var from = V; Motion.Go(owner, key, ms, t => { V = from + (v - from) * t; owner.Invalidate(); }); }
    }

    public sealed class Hands : IMessageFilter
    {
        static Hands one; public static bool Keyboard;
        public static void Ready() { if (one == null) Application.AddMessageFilter(one = new Hands()); }
        public bool PreFilterMessage(ref Message m)
        {
            if (m.Msg == 0x100 || m.Msg == 0x104) { var k = (Keys)(int)m.WParam; if (k == Keys.Tab || k >= Keys.Left && k <= Keys.Down) Show(true); }
            else if (m.Msg == 0x201) Show(false);
            // the second press of a double click on something that acts: left out, so nothing is started twice
            else if (m.Msg == 0x203) { Show(false); var c = Control.FromHandle(m.HWnd); if (c is ButtonBase || c is Drawn || c is ChoiceCard) return true; }
            return false;
        }
        static void Show(bool on) { if (Keyboard == on) return; Keyboard = on; var f = Form.ActiveForm; if (f != null && f.ActiveControl != null) Deep(f).Invalidate(); }
        static Control Deep(ContainerControl f) { Control c = f.ActiveControl; while (c is ContainerControl && ((ContainerControl)c).ActiveControl != null) c = ((ContainerControl)c).ActiveControl; return c ?? f; }
        // the ring around what the keyboard is on
        public static void Ring(Graphics g, Rectangle r, int radius, Color c) { if (!Keyboard) return; g.SmoothingMode = SmoothingMode.AntiAlias; using (var p = Ui.Round(r, radius)) using (var pen = new Pen(c, S(2f))) g.DrawPath(pen, p); }
    }

    // runs once, a moment after the last call
    public sealed class Debounce
    {
        readonly Timer t; public Debounce(int ms, Action run) { t = new Timer { Interval = ms }; t.Tick += (s, a) => { t.Stop(); run(); }; }
        public void Call() { t.Stop(); t.Start(); }
        public void Now() { if (t.Enabled) t.Interval = 1; }
    }

    // ---------------------------------------------------------------- messages at the bottom right
    public enum ToastKind { Working, Done, Note, Problem }
    public sealed class Toast : Control
    {
        public readonly ToastKind Kind; readonly string say, link; readonly Action act; readonly Timer life = new Timer(); internal readonly long Born = Environment.TickCount; float ms; bool over; internal bool Going; internal int At;
        static readonly Color Ink = Ui.Ink, Mut = Ui.Grey, Hot = Ui.Blue;
        readonly Font head = Look.F(9.75f, true), small = Look.F(9f); Rectangle close, more;
        internal Action<Toast> Gone;
        public Toast(ToastKind kind, string text, string linkText, Action onLink, int keepMs)
        {
            SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true); SetStyle(ControlStyles.Selectable, linkText != null);
            Kind = kind; say = text; link = linkText; act = onLink; TabStop = linkText != null; AccessibleRole = AccessibleRole.Alert; AccessibleName = text;
            var w = S(360); var tw = w - S(46) - (kind == ToastKind.Working ? S(80) : S(40)); var h = Look.WrapHeight(text, head, tw); Size = new Size(w, Math.Max(S(48), h + S(26) + (link == null ? 0 : S(24))));
            life.Interval = kind == ToastKind.Working ? 1000 : Math.Max(1, keepMs); life.Tick += (s, a) => { if (Kind == ToastKind.Working) { Invalidate(); return; } life.Stop(); if (Gone != null) Gone(this); }; if (keepMs > 0 || kind == ToastKind.Working) life.Start();
            // (someone reads it: it stays while the mouse is on it)
            MouseEnter += (s, a) => { over = true; if (Kind != ToastKind.Working) life.Stop(); Invalidate(); }; MouseLeave += (s, a) => { over = false; if (keepMs > 0) { life.Interval = 2500; life.Start(); } Invalidate(); };
            // (1.6.5) one with a link is reached with Tab: Enter opens it, Escape closes it, and it stays while it has the focus
            GotFocus += (s, a) => { life.Stop(); Invalidate(); }; LostFocus += (s, a) => { if (keepMs > 0) { life.Interval = 2500; life.Start(); } Invalidate(); };
        }
        protected override void OnHandleCreated(EventArgs e) { base.OnHandleCreated(e); if (Kind == ToastKind.Working) Motion.Loop(this, "ring", t => { ms = t; Invalidate(); }); AccessibilityNotifyClients(AccessibleEvents.SystemAlert, -1); }
        protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); Cursor = close.Contains(e.Location) || more.Contains(e.Location) ? Cursors.Hand : Cursors.Default; }
        protected override void OnMouseClick(MouseEventArgs e) { base.OnMouseClick(e); if (more.Contains(e.Location) && act != null) { if (Gone != null) Gone(this); act(); } else if (close.Contains(e.Location) && Gone != null) Gone(this); }
        protected override bool IsInputKey(Keys k) { return k == Keys.Enter || k == Keys.Escape || base.IsInputKey(k); }
        protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (e.KeyCode == Keys.Escape || e.KeyCode == Keys.Enter || e.KeyCode == Keys.Space) { e.Handled = true; if (Gone != null) Gone(this); if (e.KeyCode != Keys.Escape && act != null) act(); } }
        protected override void Dispose(bool d) { if (d) { life.Dispose(); head.Dispose(); small.Dispose(); } base.Dispose(d); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.Clear(Parent == null ? Color.White : Look.Page); g.SmoothingMode = SmoothingMode.AntiAlias; Look.Box(g, new Rectangle(0, 0, Width - 1, Height - 1), S(8), Color.White, Look.EdgeHot);
            var i = new Rectangle(S(16), S(15), S(18), S(18));
            if (Kind == ToastKind.Working) Motion.Ring(g, i, ms, Look.Gold, Ui.Track); else { using (var b = new SolidBrush(Kind == ToastKind.Done ? Ui.Green : Kind == ToastKind.Problem ? Ui.Red : Ui.Blue)) g.FillEllipse(b, i); Ico.Draw(g, Kind == ToastKind.Done ? Ico.Ok : Kind == ToastKind.Problem ? Ico.Close : Ico.Info, S(10f), i, Color.White); }
            // (what runs longer than three seconds says for how long)
            var sec = Kind == ToastKind.Working ? unchecked(Environment.TickCount - (int)Born) / 1000 : 0; if (sec >= 3) Look.Text(g, sec < 60 ? sec + " s" : sec / 60 + " min " + sec % 60 + " s", small, new Rectangle(Width - S(76), 0, S(62), Height - 1), Mut, TextFormatFlags.Right);
            var tw = Width - S(46) - (Kind == ToastKind.Working ? S(80) : S(40)); var h = Look.WrapHeight(say, head, tw); Look.Wrap(g, say, head, new Rectangle(S(46), link == null ? (Height - h) / 2 : S(13), tw, h + 2), Ink);
            more = Rectangle.Empty; if (link != null) { more = new Rectangle(S(46), S(13) + h + S(4), TextRenderer.MeasureText(link, small).Width + S(4), S(22)); Look.Text(g, link, small, more, Hot); if (Focused) Hands.Ring(g, more, S(4), Hot); }
            close = Rectangle.Empty; if (Kind != ToastKind.Working) { close = new Rectangle(Width - S(34), S(10), S(26), S(26)); Ico.Draw(g, Ico.Close, S(10f), close, over ? Ink : Mut); }
        }
    }
    public sealed class Toasts
    {
        readonly Form f; readonly Func<int> floor; readonly List<Toast> shown = new List<Toast>(); Toast working; readonly Timer late = new Timer { Interval = 300 }; string waiting;
        public Toasts(Form form, Func<int> bottom) { f = form; floor = bottom; late.Tick += (s, a) => { late.Stop(); if (waiting != null && !f.IsDisposed) { working = Add(new Toast(ToastKind.Working, waiting, null, null, 0)); waiting = null; } }; f.Resize += (s, a) => Place(false); f.FormClosed += (s, a) => late.Dispose(); }
        public IEnumerable<string> Texts { get { return shown.Select(x => x.AccessibleName).ToList(); } }
        // said only when it takes longer than a moment (0.3 s), and then long enough to be read (0.5 s)
        public void Working(string text) { waiting = text; late.Stop(); late.Start(); }
        public void Finished()
        {
            waiting = null; late.Stop(); foreach (var n in shown.Where(x => x.Kind == ToastKind.Note).ToList()) Remove(n); var w = working; working = null; if (w == null) return; var left = 500 - (Environment.TickCount - (int)w.Born);
            if (left <= 0 || Motion.Off) Remove(w); else { var t = new Timer { Interval = left }; t.Tick += (s, a) => { t.Dispose(); Remove(w); }; t.Start(); }
        }
        public void Done(string text, string link = null, Action act = null) { Add(new Toast(ToastKind.Done, text, link, act, link == null ? 5000 : 20000)); }
        public void Problem(string text, string link, Action act) { Add(new Toast(ToastKind.Problem, text, link, act, 20000)); }
        public void Note(string text) { if (shown.Any(x => x.Kind == ToastKind.Note && x.AccessibleName == text && !x.Going)) return; Add(new Toast(ToastKind.Note, text, null, null, 4000)); }
        public void Clear() { waiting = null; late.Stop(); foreach (var t in shown.ToList()) Remove(t); }
        Toast Add(Toast t)
        {
            foreach (var old in shown.Where(x => x.Kind != ToastKind.Working).Reverse().Skip(1).ToList()) Remove(old);   // (at most two of the past)
            t.Gone = Remove; shown.Add(t); f.Controls.Add(t); t.Location = new Point(Left(t), floor()); t.BringToFront(); Place(true); return t;
        }
        int Left(Toast t) { return f.ClientSize.Width - t.Width - S(20); }
        void Remove(Toast t) { if (t.Going || !shown.Contains(t)) return; t.Going = true; shown.Remove(t); var x = t.Left; Motion.Go(t, "move", Motion.Fast, v => t.Left = x + (int)(S(40) * v), () => { f.Controls.Remove(t); t.Dispose(); }); Place(true); }
        void Place(bool move)
        {
            var y = floor() - S(16);
            foreach (var t in Enumerable.Reverse(shown)) { y -= t.Height; var to = y; var from = t.Top; t.Left = Left(t); if (t.At != to || !move) { t.At = to; var t1 = t; if (move) Motion.Go(t1, "move", Motion.Normal, v => t1.Top = from + (int)((to - from) * v)); else { Motion.Stop(t1, "move"); t1.Top = to; } } y -= S(8); }
        }
    }

    // ---------------------------------------------------------------- the window behind a dialog, darker
    public sealed class Shade : Control
    {
        [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
        readonly Bitmap picture; float dark;
        Shade(Bitmap b) { picture = b; SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.Opaque, true); SetStyle(ControlStyles.Selectable, false); TabStop = false; AccessibleRole = AccessibleRole.None; }
        protected override void OnPaint(PaintEventArgs e) { e.Graphics.DrawImageUnscaled(picture, 0, 0); using (var b = new SolidBrush(Color.FromArgb((int)(92 * dark), 4, 20, 50))) e.Graphics.FillRectangle(b, ClientRectangle); }
        protected override void Dispose(bool d) { if (d) picture.Dispose(); base.Dispose(d); }
        // the client area of a window as it is now (null: it can't be read; then nothing gets darker, and nothing else changes)
        internal static Bitmap Take(Control c)
        {
            if (!c.IsHandleCreated || c.ClientSize.Width < 10 || c.ClientSize.Height < 10) return null; var b = new Bitmap(c.ClientSize.Width, c.ClientSize.Height);
            using (var g = Graphics.FromImage(b)) { var dc = g.GetHdc(); var ok = false; try { ok = PrintWindow(c.Handle, dc, 3); } finally { g.ReleaseHdc(dc); } if (!ok) { b.Dispose(); return null; } }
            return b;
        }
        // for a dialog of this owner: on while it is open. Called before the dialog shows
        public static void Behind(Form dialog)
        {
            Shade s = null;
            dialog.Load += (o, a) =>
            {
                var w = dialog.Owner; if (w == null || !w.Visible || w.Opacity < 1 || w.Controls.OfType<Shade>().Any()) return;
                var b = Take(w); if (b == null) return; s = new Shade(b) { Bounds = w.ClientRectangle }; w.Controls.Add(s); s.BringToFront(); var x = s; Motion.Go(x, "dark", Motion.Normal, t => { x.dark = t; x.Invalidate(); });
            };
            dialog.FormClosed += (o, a) => { var x = s; s = null; if (x == null || x.IsDisposed) return; var p = x.Parent; Action end = () => { if (p != null && !p.IsDisposed) p.Controls.Remove(x); x.Dispose(); }; Motion.Stop(x, "dark"); end(); };
        }
        // a dialog comes up: a short way from below, from clear to solid
        public static void Rise(Form f)
        {
            f.Load += (s, a) => { if (!Motion.Off) f.Opacity = 0; };
            f.Shown += (s, a) => { if (Motion.Off) { f.Opacity = 1; return; } var y = f.Top; var way = S(10); Motion.Go(f, "rise", Motion.Normal, t => { f.Opacity = Math.Min(1, 0.02 + t); f.Top = y + (int)Math.Round(way * (1 - t)); }, () => f.Opacity = 1); };
        }
    }

    // ---------------------------------------------------------------- the drop-down list in the panel's look (still a ComboBox)
    public sealed class Drop : ComboBox
    {
        public bool Dark; public string Nothing = ""; bool hot; readonly Glow glow;
        public Drop() { glow = new Glow(this, "hot"); DropDownStyle = ComboBoxStyle.DropDownList; DrawMode = DrawMode.OwnerDrawFixed; FlatStyle = FlatStyle.Standard; SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); ItemHeight = S(26); Cursor = Cursors.Hand; IntegralHeight = false; MaxDropDownItems = 12; }
        protected override void OnMouseEnter(EventArgs e) { base.OnMouseEnter(e); hot = true; glow.To(1); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hot = false; glow.To(0); }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
        protected override void OnSelectedIndexChanged(EventArgs e) { base.OnSelectedIndexChanged(e); Invalidate(); }
        protected override void OnEnabledChanged(EventArgs e) { base.OnEnabledChanged(e); Invalidate(); }
        protected override void OnDropDown(EventArgs e) { base.OnDropDown(e); var w = Items.Cast<object>().Select(x => TextRenderer.MeasureText(x.ToString(), Font).Width + S(34)).DefaultIfEmpty(0).Max(); DropDownWidth = Math.Max(Width, w); DropDownHeight = Math.Min(12, Math.Max(1, Items.Count)) * ItemHeight + S(4); Invalidate(); }
        protected override void OnDropDownClosed(EventArgs e) { base.OnDropDownClosed(e); Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; using (var b = new SolidBrush(Parent == null ? Color.White : Parent.BackColor)) g.FillRectangle(b, ClientRectangle);
            var on = DroppedDown || Focused && Hands.Keyboard; Color fill = Dark ? Motion.Mix(Color.FromArgb(18, 48, 95), Color.FromArgb(66, 54, 150), glow.V) : !Enabled ? Look.Faint : Motion.Mix(Color.White, Look.Hover, glow.V), line = Dark ? (on ? Look.Gold : Color.FromArgb(128, 118, 196)) : on ? Ui.Blue : Motion.Mix(Look.Edge, Look.EdgeHot, glow.V);
            Look.Box(g, new Rectangle(0, 0, Width - 1, Height - 1), S(6), fill, line, on ? S(1.6f) : 1f);
            var ink = Dark ? (Enabled ? Color.White : Look.NavyText) : Enabled ? Ui.Ink : Look.Off; Look.Text(g, SelectedItem == null ? Nothing : SelectedItem.ToString(), Font, new Rectangle(S(10), 0, Width - S(36), Height - 1), ink);
            Ico.Draw(g, Ico.Down, S(10f), new Rectangle(Width - S(28), 0, S(20), Height), Dark ? Look.NavyText : Enabled ? Ui.Grey : Look.Off);
        }
        protected override void OnDrawItem(DrawItemEventArgs e)
        {
            if (e.Index < 0) return; var over = (e.State & DrawItemState.Selected) != 0; var now = e.Index == SelectedIndex; using (var b = new SolidBrush(over ? Look.BlueSoft : Color.White)) e.Graphics.FillRectangle(b, e.Bounds);
            Look.Text(e.Graphics, Items[e.Index].ToString(), Font, new Rectangle(e.Bounds.X + S(10), e.Bounds.Y, e.Bounds.Width - S(32), e.Bounds.Height), Ui.Ink); if (now) Ico.Draw(e.Graphics, Ico.Ok, S(12f), new Rectangle(e.Bounds.Right - S(24), e.Bounds.Y, S(18), e.Bounds.Height), Ui.Blue);
        }
    }

    // a text field on a bar of controls: its frame, a magnifier, and a cross that empties it
    public sealed class SearchBox : Panel
    {
        public SearchBox(TextBox t, int width)
        {
            Size = new Size(width, S(32)); BackColor = Look.Page; Margin = P(0, 3, 8, 0); t.Parent = this; t.Font = Look.F(9.5f); t.Bounds = new Rectangle(0, 0, width, S(32)); Frames.Around(t); t.Left += S(20); t.Width -= S(42); Cursor = Cursors.IBeam;
            var over = Look.F(9f); t.TextChanged += (s, a) => Invalidate(); MouseMove += (s, a) => Cursor = t.Text.Length > 0 && a.X > Width - S(28) ? Cursors.Hand : Cursors.IBeam; MouseClick += (s, a) => { if (t.Text.Length > 0 && a.X > Width - S(28)) t.Text = ""; t.Focus(); };
            t.KeyDown += (s, a) => { if (a.KeyCode == Keys.Escape && t.Text.Length > 0) { t.Text = ""; a.SuppressKeyPress = true; } };
            Paint += (s, a) => { a.Graphics.SmoothingMode = SmoothingMode.AntiAlias; Look.Box(a.Graphics, new Rectangle(0, 0, Width - 1, Height - 1), S(6), Color.White, t.Focused ? Ui.Blue : Look.Edge, t.Focused ? S(1.8f) : 1f); Ico.Draw(a.Graphics, "\uE721", S(13f), R(8, 0, 18, 32), Ui.Grey); if (t.Text.Length > 0) Ico.Draw(a.Graphics, Ico.Close, S(9f), new Rectangle(Width - S(28), 0, S(22), S(32)), Ui.Grey); };
        }
    }

    // ---------------------------------------------------------------- the frame of a text field, drawn by what holds it
    public static class Frames
    {
        static readonly ConditionalWeakTable<TextBox, object> done = new ConditionalWeakTable<TextBox, object>();
        public static void Around(TextBox t)
        {
            object o; if (t.Parent == null || t.ReadOnly && t.Multiline || done.TryGetValue(t, out o)) return; done.Add(t, new object());
            var p = t.Parent; var was = t.Bounds; var hot = new Glow(t, "hot"); t.BorderStyle = BorderStyle.None; int px = S(9), py = t.Multiline ? S(7) : 0;
            Func<Rectangle> box; if (t.Multiline) { t.Bounds = new Rectangle(was.X + px, was.Y + py, was.Width - 2 * px, was.Height - 2 * py); box = () => Rectangle.Inflate(t.Bounds, px, py); }
            else { var h = S(32); t.Width = was.Width - 2 * px; var inner = t.PreferredHeight; var above = (h - inner) / 2; if (t.ReadOnly) t.BackColor = Ui.Soft; t.Location = new Point(was.X + px, was.Y + above); box = () => new Rectangle(t.Left - px, t.Top - above, t.Width + 2 * px, h); }
            Action again = () => p.Invalidate(Rectangle.Inflate(box(), S(3), S(3)));
            t.GotFocus += (s, a) => again(); t.LostFocus += (s, a) => again(); t.EnabledChanged += (s, a) => again(); t.VisibleChanged += (s, a) => again(); t.Move += (s, a) => p.Invalidate(); t.Resize += (s, a) => p.Invalidate(); t.MouseEnter += (s, a) => { hot.To(1); again(); }; t.MouseLeave += (s, a) => { hot.To(0); again(); };
            p.Paint += (s, a) => { if (!t.Visible) return; a.Graphics.SmoothingMode = SmoothingMode.AntiAlias; var r = box(); Look.Box(a.Graphics, new Rectangle(r.X, r.Y, r.Width - 1, r.Height - 1), S(6), t.BackColor, t.Focused ? Ui.Blue : Look.Edge, t.Focused ? S(1.8f) : 1f); };
            p.MouseDown += (s, a) => { if (t.Visible && t.Enabled && box().Contains(a.Location)) t.Focus(); };
        }
    }
}
