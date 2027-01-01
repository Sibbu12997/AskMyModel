// Ask My Model Server Panel - the look of the window (1.6.0, 29 Dec 2026: the same as the documentation's, the owner: "the documentation looks
// like a big production company's, but the panel doesn't"). White pages with quiet lines, one navy bar with the logo, one blue for what
// can be clicked, orange only for Ask My Model's own part. Every size goes through Dpi.S, every font through Look.F: sharp at any scaling.
// Drawn by hand; no data and no logic here.
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using static AskMyModel.Dpi;

namespace AskMyModel
{
    // Windows' own icon font (Windows 10 / Server 2016 and newer)
    public static class Ico
    {
        public const string Home = "\uE80F", Robot = "\uE99A", Chart = "\uE9D2", Report = "\uE9F9", People = "\uE716", Person = "\uE77B", Globe = "\uE774", Lock = "\uE72E", Shield = "\uEA18", Sync = "\uE895",
            History = "\uE81C", Pulse = "\uE9D9", Refresh = "\uE72C", Add = "\uE710", Settings = "\uE713", More = "\uE712", Help = "\uE897", Copy = "\uE8C8", Ok = "\uE73E", Warn = "\uE7BA", Error = "\uE783",
            Download = "\uE896", Undo = "\uE777", Save = "\uE74E", Key = "\uE8D7", Server = "\uE968", Chip = "\uE950", Disk = "\uEDA2", Library = "\uE8F1", Chat = "\uE8BD", Bolt = "\uE945", Cloud = "\uE753", Leave = "\uF3B1",
            Folder = "\uE838", Book = "\uE82D", Clock = "\uE823", Tools = "\uE90F", Layers = "\uE81E", Restart = "\uE7AD", Checklist = "\uE9D5", Swap = "\uE8AB", Menu = "\uE700", Info = "\uE946", Close = "\uE711", Search = "\uE721", Panel = "\uE89F", Down = "\uE70D", Up = "\uE70E", Go = "\uE76C", Bell = "\uEA8F";
        static readonly string family = Pick();
        static string Pick() { foreach (var n in new[] { "Segoe Fluent Icons", "Segoe MDL2 Assets" }) try { using (var f = new FontFamily(n)) return f.Name; } catch (ArgumentException) { } return null; }
        static readonly Dictionary<float, Font> fonts = new Dictionary<float, Font>();
        public static bool Any { get { return family != null; } }
        // px: already in the screen's own pixels (S)
        public static void Draw(Graphics g, string glyph, float px, Rectangle r, Color c)
        {
            if (family == null || string.IsNullOrEmpty(glyph)) return; px = (float)Math.Round(px);
            Font f; if (!fonts.TryGetValue(px, out f)) fonts[px] = f = new Font(family, px, FontStyle.Regular, GraphicsUnit.Pixel);
            var was = g.TextRenderingHint; g.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
            using (var b = new SolidBrush(c)) using (var sf = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center, FormatFlags = StringFormatFlags.NoClip | StringFormatFlags.NoWrap })
                g.DrawString(glyph, f, b, new RectangleF(r.X, r.Y + 0.5f, r.Width, r.Height), sf);
            g.TextRenderingHint = was;
        }
    }

    public static class Look
    {
        public static readonly Color Navy = Color.FromArgb(36, 26, 102), NavySel = Color.FromArgb(62, 50, 140), NavyHot = Color.FromArgb(50, 38, 122), NavyText = Color.FromArgb(222, 218, 250), Gold = Color.FromArgb(20, 184, 166), Page = Color.White, Rail = Color.FromArgb(236, 239, 243), Side = Color.FromArgb(245, 246, 248), SideHot = Color.FromArgb(232, 236, 242), Edge2 = Color.FromArgb(224, 229, 236), FaceBack = Color.FromArgb(207, 220, 240),
            Faint = Color.FromArgb(238, 242, 247), Hover = Color.FromArgb(246, 248, 251), BlueSoft = Color.FromArgb(239, 237, 253), Edge = Color.FromArgb(203, 213, 225), EdgeHot = Color.FromArgb(127, 147, 176), Off = Color.FromArgb(150, 160, 175);
        const TextFormatFlags One = TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine;
        public static void Text(Graphics g, string s, Font f, Rectangle r, Color c, TextFormatFlags more = TextFormatFlags.Left) { TextRenderer.DrawText(g, s, f, r, c, One | more); }
        public static void Wrap(Graphics g, string s, Font f, Rectangle r, Color c) { TextRenderer.DrawText(g, s, f, r, c, TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis); }
        public static int Long(string s, Font f) { return TextRenderer.MeasureText(s ?? "", f, Size.Empty, TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine).Width; }
        public static int WrapHeight(string s, Font f, int w) { return string.IsNullOrEmpty(s) ? 0 : TextRenderer.MeasureText(s, f, new Size(Math.Max(20, w), 0), TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl | TextFormatFlags.NoPrefix).Height; }
        // points as everywhere in Windows, made in the screen's own pixels
        public static Font F(float size, bool strong = false, FontStyle style = FontStyle.Regular) { return new Font(strong ? "Segoe UI Semibold" : "Segoe UI", S(size * 96f / 72f), style, GraphicsUnit.Pixel); }
        public static Font Mono(float size) { return new Font("Consolas", S(size * 96f / 72f), FontStyle.Regular, GraphicsUnit.Pixel); }
        public static void Fill(Graphics g, Rectangle r, int radius, Color c) { using (var p = Ui.Round(r, radius)) using (var b = new SolidBrush(c)) g.FillPath(b, p); }
        public static void Box(Graphics g, Rectangle r, int radius, Color fill, Color line, float w = 1f) { using (var p = Ui.Round(r, radius)) using (var b = new SolidBrush(fill)) using (var pen = new Pen(line, w)) { g.FillPath(b, p); g.DrawPath(pen, p); } }
        public static void Rule(Graphics g, int x, int y, int x2) { using (var p = new Pen(Ui.Line)) g.DrawLine(p, x, y, x2, y); }
        public static Color Of(Level l, bool grey) { return grey ? Ui.Grey : Ui.Of(l); }

        // (1.7.0) a name as two letters in a circle, with its light: a server in the list, the person at the top
        public static string Letters(string name) { var w = (name ?? "").Split(new[] { ' ', '_', '-', '.', '(' }, StringSplitOptions.RemoveEmptyEntries); return w.Length == 0 ? "" : (w.Length == 1 ? w[0].Substring(0, Math.Min(2, w[0].Length)) : w[0].Substring(0, 1) + w[1].Substring(0, 1)).ToUpperInvariant(); }
        static readonly Font faceFont = F(9f, true);
        // (1.7.1) the small words beside the mouse, in the panel's own look (Windows drew a grey box with a shadow)
        public static ToolTip Tips(int wait = 500)
        {
            var t = new ToolTip { InitialDelay = wait, ReshowDelay = 100, AutoPopDelay = 30000, OwnerDraw = true, BackColor = Color.White }; var f = F(9f); const TextFormatFlags how = TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix;
            t.Popup += (s, a) => { var w = TextRenderer.MeasureText(t.GetToolTip(a.AssociatedControl), f, new Size(S(340), 0), how); a.ToolTipSize = new Size(w.Width + S(18), w.Height + S(12)); };
            t.Draw += (s, a) => { a.Graphics.Clear(Color.White); using (var p = new Pen(EdgeHot)) a.Graphics.DrawRectangle(p, 0, 0, a.Bounds.Width - 1, a.Bounds.Height - 1); TextRenderer.DrawText(a.Graphics, a.ToolTipText, f, new Rectangle(S(9), S(6), a.Bounds.Width - S(16), a.Bounds.Height - S(10)), Ui.Ink, how); };
            return t;
        }
        public static void Face(Graphics g, Rectangle r, string name, Color? light, Color behind)
        {
            using (var b = new SolidBrush(FaceBack)) g.FillEllipse(b, r); Text(g, Letters(name), faceFont, r, Navy, TextFormatFlags.HorizontalCenter); if (light == null) return; var d = new Rectangle(r.Right - S(11), r.Bottom - S(11), S(13), S(13));
            using (var b = new SolidBrush(behind)) g.FillEllipse(b, d); using (var b = new SolidBrush(light.Value)) g.FillEllipse(b, Rectangle.Inflate(d, -S(2), -S(2)));
        }

        // ---------------------------------------------------------------- the logo (the visual's own: Visual\Source\assets\icon.png)
        static Image logo;
        public static Image Logo { get { return logo ?? (logo = Image.FromStream(new MemoryStream(Convert.FromBase64String(LogoData)))); } }

        // ---------------------------------------------------------------- buttons: any Windows Forms button, drawn rounded; main: the blue one
        // Its looks glide: 83 ms when the mouse comes or goes. Pressed: at once. Busy: a turning ring where the icon is.
        sealed class Style { public bool Main, Danger, Down, Busy, Dark; public float Ms; public string Icon; public Glow Hot; }
        static readonly ConditionalWeakTable<Button, Style> styles = new ConditionalWeakTable<Button, Style>();
        static readonly System.Reflection.MethodInfo setStyle = typeof(Control).GetMethod("SetStyle", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
        public static Button Dress(Button b, bool main = false, string icon = null, bool danger = false, bool dark = false)
        {
            Style st; if (styles.TryGetValue(b, out st)) { if (main) st.Main = true; if (danger) st.Danger = true; if (icon != null) st.Icon = icon; b.Invalidate(); return b; }
            st = new Style { Main = main, Icon = icon, Danger = danger, Dark = dark, Hot = new Glow(b, "hot") }; styles.Add(b, st);
            setStyle.Invoke(b, new object[] { ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint, true });
            b.FlatStyle = FlatStyle.Flat; b.FlatAppearance.BorderSize = 0; b.FlatAppearance.MouseOverBackColor = b.FlatAppearance.MouseDownBackColor = Color.Transparent; b.Cursor = Cursors.Hand; b.UseVisualStyleBackColor = false;
            b.MouseEnter += (s, a) => st.Hot.To(1); b.MouseLeave += (s, a) => { st.Down = false; st.Hot.To(0, 120); };
            b.MouseDown += (s, a) => { st.Down = true; b.Invalidate(); }; b.MouseUp += (s, a) => { st.Down = false; b.Invalidate(); };
            b.EnabledChanged += (s, a) => { if (!b.Enabled) st.Hot.To(0, 0); b.Invalidate(); }; b.TextChanged += (s, a) => b.Invalidate();
            b.Paint += (s, a) => Draw(b, st, a.Graphics);
            return b;
        }
        public static void Main(Button b, bool main) { Style st; if (styles.TryGetValue(b, out st) && st.Main != main) { st.Main = main; b.Invalidate(); } }
        public static void Busy(Button b, bool on) { Style st; if (!styles.TryGetValue(b, out st) || st.Busy == on) return; st.Busy = on; if (on) Motion.Loop(b, "ring", t => { st.Ms = t; b.Invalidate(); }); else Motion.Stop(b, "ring"); b.Invalidate(); }
        static void Draw(Button b, Style st, Graphics g)
        {
            var back = b.Parent == null ? Page : b.Parent.BackColor; using (var br = new SolidBrush(back)) g.FillRectangle(br, b.ClientRectangle);
            g.SmoothingMode = SmoothingMode.AntiAlias; var h = b.Enabled ? st.Hot.V : 0f;
            var r = new Rectangle(0, 0, b.Width - 1, b.Height - 1); Color fill, line, ink, icon; var on = b.Enabled || st.Busy;
            if (st.Dark)
            {
                if (st.Main) { fill = st.Down ? Color.FromArgb(214, 226, 243) : Motion.Mix(Color.White, Color.FromArgb(234, 232, 251), h); line = fill; ink = Navy; icon = Ui.Blue; if (!on) { fill = line = Color.FromArgb(150, 142, 206); ink = icon = Navy; } }
                else { fill = st.Down ? Color.FromArgb(78, 66, 160) : Motion.Mix(Navy, NavySel, h); line = b.Text.Length == 0 ? fill : Motion.Mix(Color.FromArgb(128, 118, 196), Color.FromArgb(140, 163, 200), h); ink = icon = on ? Color.White : Color.FromArgb(150, 142, 206); }
            }
            else if (!on) { fill = Faint; line = Ui.Line; ink = icon = Off; }
            else if (st.Danger) { fill = st.Down ? Color.FromArgb(128, 18, 14) : Motion.Mix(Ui.Red, Color.FromArgb(150, 28, 22), h); line = fill; ink = icon = Color.White; }
            else if (st.Main) { fill = st.Down ? Color.FromArgb(50, 40, 156) : Motion.Mix(Ui.Blue, Color.FromArgb(62, 50, 184), h); line = fill; ink = icon = Color.White; }
            else { fill = st.Down ? Color.FromArgb(226, 233, 242) : Motion.Mix(Color.White, Hover, h); line = b.Text.Length == 0 ? fill : Motion.Mix(Edge, EdgeHot, h); ink = Ui.Ink; icon = b.Text.Length == 0 ? Motion.Mix(Ui.Grey, Navy, h) : Ui.Blue; }
            Box(g, r, S(6), fill, line);
            var tw = TextRenderer.MeasureText(g, b.Text, b.Font).Width; var ic = st.Busy || st.Icon != null && Ico.Any; var iw = !ic ? 0 : b.Text.Length == 0 ? S(16) : S(22); var x = Math.Max(S(6), (b.Width - tw - iw) / 2); var ir = b.Text.Length == 0 ? b.ClientRectangle : new Rectangle(x, 0, S(16), b.Height);
            if (st.Busy) Motion.Ring(g, new Rectangle(ir.X + (ir.Width - S(14)) / 2, (b.Height - S(14)) / 2, S(14), S(14)), st.Ms, icon, Color.FromArgb(60, icon)); else if (ic) Ico.Draw(g, st.Icon, S(15f), ir, icon);
            if (b.Text.Length > 0) Text(g, b.Text, b.Font, new Rectangle(x + iw, 0, Math.Max(S(10), b.Width - x - iw - S(2)), b.Height - 1), ink);
            if (b.Focused && b.Enabled) Hands.Ring(g, new Rectangle(S(2), S(2), b.Width - S(4) - 1, b.Height - S(4) - 1), S(5), st.Dark ? Gold : st.Main || st.Danger ? Color.White : Ui.Blue);
        }
        // a whole window (every dialog passes here, Ui.Fit): its buttons, the main one blue, its tables and fields
        public static void Window(Form f)
        {
            foreach (var b in All(f).OfType<Button>()) Dress(b, b == f.AcceptButton || f.AcceptButton == null && b.Text == "Check and save");
            foreach (var l in All(f).OfType<ListView>()) Table(l);
            foreach (var l in All(f).OfType<LinkLabel>()) Link(l);
            if (f.BackColor.ToArgb() == SystemColors.Control.ToArgb()) f.BackColor = Page; f.ShowIcon = false;
        }
        public static void Link(LinkLabel l) { l.LinkColor = l.VisitedLinkColor = Ui.Blue; l.ActiveLinkColor = Ui.BlueDark; l.LinkBehavior = LinkBehavior.HoverUnderline; }
        public static IEnumerable<Control> All(Control c) { foreach (Control x in c.Controls) { yield return x; foreach (var y in All(x)) yield return y; } }

        // ---------------------------------------------------------------- a list whose entries are more than a line of a table: a picture or letters, the name,
        // what there is to know in one line, and its state at the right end. Still a ListView: the arrows, choosing and a screen reader as before
        public sealed class Entry { public string Icon, Title = "", Sub = "", Right = ""; public Level? Light; public bool Strong; }
        public static void Rich(ListView l, Func<ListViewItem, Entry> look)
        {
            tables.Add(l, new object()); l.SmallImageList = new ImageList { ImageSize = new Size(1, Math.Min(256, S(60))) }; l.BorderStyle = BorderStyle.None; l.BackColor = Color.White; l.HeaderStyle = ColumnHeaderStyle.None; l.OwnerDraw = true;
            typeof(Control).GetProperty("DoubleBuffered", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).SetValue(l, true, null); var name = F(10f, true); var sub = F(8.75f); var right = F(9f); var over = -1;
            Action wide = () => { for (var i = 1; i < l.Columns.Count; i++) if (l.Columns[i].Width != 0) l.Columns[i].Width = 0; if (l.Columns.Count > 0 && l.Columns[0].Width != l.ClientSize.Width) l.Columns[0].Width = l.ClientSize.Width; }; l.ClientSizeChanged += (s, a) => wide(); l.HandleCreated += (s, a) => wide();
            Action<int> hot = n => { if (n == over) return; var was = over; over = n; foreach (var i in new[] { was, n }) if (i >= 0 && i < l.Items.Count) try { l.Invalidate(l.GetItemRect(i)); } catch (ArgumentException) { } }; l.MouseMove += (s, a) => { var it = l.GetItemAt(S(6), a.Y); hot(it == null ? -1 : it.Index); }; l.MouseLeave += (s, a) => hot(-1); l.SelectedIndexChanged += (s, a) => l.Invalidate();
            l.DrawSubItem += (s, a) => { }; l.DrawItem += (s, a) =>
            {
                var g = a.Graphics; var r = new Rectangle(0, a.Bounds.Y, l.ClientSize.Width, a.Bounds.Height); using (var b = new SolidBrush(Color.White)) g.FillRectangle(b, r); g.SmoothingMode = SmoothingMode.AntiAlias; var e = look(a.Item); var on = a.Item.Selected; var box = new Rectangle(r.X, r.Y + S(2), r.Width - S(2), r.Height - S(4));
                if (on) Box(g, box, S(8), BlueSoft, Ui.Blue); else if (a.ItemIndex == over) Fill(g, box, S(8), Side); var c = new Rectangle(S(14), r.Y + (r.Height - S(36)) / 2, S(36), S(36));
                if (e.Icon == null) Face(g, c, e.Title, null, Color.White); else { using (var b = new SolidBrush(on ? Color.White : Side)) g.FillEllipse(b, c); Ico.Draw(g, e.Icon, S(17f), c, e.Strong ? Ui.Blue : Ui.Grey); }
                var rw = e.Right.Length == 0 ? 0 : Long(e.Right, right) + S(30); var w = box.Right - S(64) - rw - S(10); Text(g, e.Title, name, new Rectangle(S(62), r.Y + S(9), w, S(22)), Ui.Ink); Text(g, e.Sub, sub, new Rectangle(S(62), r.Y + S(31), w, S(20)), Ui.Grey); if (rw == 0) return;
                var x = box.Right - rw; if (e.Light != null) using (var b = new SolidBrush(Ui.Of(e.Light.Value))) g.FillEllipse(b, x + S(4), r.Y + r.Height / 2 - S(4), S(8), S(8)); Text(g, e.Right, right, new Rectangle(x + S(17), r.Y, rw - S(17), r.Height - 1), e.Light == null || e.Light == Level.Ok ? Ui.Grey : Ui.Of(e.Light.Value));
            };
            l.GotFocus += (s, a) => { if (l.SelectedIndices.Count == 0 && l.Items.Count > 0 && Hands.Keyboard) l.Items[0].Selected = true; };
        }

        // ---------------------------------------------------------------- tables: airy rows, a quiet header, the row under the mouse
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, [System.Runtime.InteropServices.Out] int[] r);
        [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool ShowScrollBar(IntPtr h, int bar, bool show);
        static readonly ConditionalWeakTable<ListView, object> tables = new ConditionalWeakTable<ListView, object>();
        public static void Table(ListView l)
        {
            object o; if (tables.TryGetValue(l, out o)) return; tables.Add(l, new object());
            if (l.SmallImageList == null && l.View == View.Details) l.SmallImageList = new ImageList { ImageSize = new Size(1, Math.Min(256, S(30))) };
            l.BorderStyle = BorderStyle.None; l.BackColor = Color.White; l.GridLines = false;
            if (l.View != View.Details || l.OwnerDraw) return;
            if (K > 1f) foreach (ColumnHeader c in l.Columns) c.Width = S(c.Width);
            // (the last column takes the room that is left)
            // (1.7.0) less room than drawn for: the columns marked as less important step aside first (Tag; a screen reader still reads them), then the
            // wide ones give up to half of their width; a date is never cut. Only then the list scrolls sideways
            var drawn = l.Columns.Cast<ColumnHeader>().Select(c => c.Width).ToArray(); var less = l.Columns.Cast<ColumnHeader>().Select(c => c.Tag != null).ToArray();
            // (Windows Forms goes on saying the old inner width when a scroll bar comes: asked from Windows itself)
            var laid = -1; Func<int> inner = () => { var c = new int[4]; return l.IsHandleCreated && GetClientRect(l.Handle, c) ? c[2] : l.ClientSize.Width; }; Action fill = () =>
            {
                if (drawn.Length == 0 || drawn.Length != l.Columns.Count || l.ClientSize.Width < S(60)) return; var room = laid = inner(); var w = (int[])drawn.Clone();
                for (var i = w.Length - 1; i >= 0 && w.Sum() > room; i--) if (less[i]) w[i] = 0;
                var over_ = w.Sum() - room; if (over_ > 0) { var big = w.Where(x => x > S(125)).Sum(); if (big > 0) { var part = Math.Max(0.5, 1 - over_ / (double)big); for (var i = 0; i < w.Length; i++) if (w[i] > S(125)) w[i] = (int)(w[i] * part); } } else w[w.Length - 1] -= over_;
                for (var i = 0; i < w.Length; i++) if (l.Columns[i].Width != w[i]) l.Columns[i].Width = w[i];
                if (w.Sum() <= room && l.IsHandleCreated) ShowScrollBar(l.Handle, 0, false);   // (0: the one at the bottom; it stays by itself after the columns got narrower)
            };
            l.ClientSizeChanged += (s, a) => fill(); l.HandleCreated += (s, a) => fill();
            if (l.CheckBoxes) return;
            l.OwnerDraw = true; var head = F(9f, true); typeof(Control).GetProperty("DoubleBuffered", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic).SetValue(l, true, null);
            var over = -1; Action<int> hot = n => { if (n == over) return; var was = over; over = n; foreach (var i in new[] { was, n }) if (i >= 0 && i < l.Items.Count) try { l.Invalidate(l.GetItemRect(i)); } catch (ArgumentException) { } };
            l.MouseMove += (s, a) => { var it = l.GetItemAt(S(6), a.Y); hot(it == null ? -1 : it.Index); }; l.MouseLeave += (s, a) => hot(-1);
            l.DrawItem += (s, a) => { if (a.ItemIndex >= 0 && laid != inner()) { laid = inner(); l.BeginInvoke(fill); } };   // (a scroll bar came with the entries: Windows doesn't say so)
            l.GotFocus += (s, a) => { if (l.SelectedIndices.Count == 0 && l.Items.Count > 0) (l.FocusedItem ?? l.Items[0]).Selected = true; };   // (1.6.5: where the keyboard is can be seen)
            l.DrawSubItem += (s, a) =>
            {
                var sel = a.Item.Selected; using (var b = new SolidBrush(sel ? Color.FromArgb(222, 235, 250) : a.ItemIndex == over ? Hover : Color.White)) a.Graphics.FillRectangle(b, a.Bounds);
                using (var p = new Pen(Faint)) a.Graphics.DrawLine(p, a.Bounds.Left, a.Bounds.Bottom - 1, a.Bounds.Right, a.Bounds.Bottom - 1);
                var ink = a.Item.UseItemStyleForSubItems ? a.Item.ForeColor : a.SubItem.ForeColor; if (ink == SystemColors.WindowText || ink.IsEmpty) ink = Ui.Ink;
                var right = a.Header != null && a.Header.TextAlign == HorizontalAlignment.Right;
                Text(a.Graphics, a.SubItem.Text, a.Item.UseItemStyleForSubItems ? a.Item.Font : a.SubItem.Font, new Rectangle(a.Bounds.X + S(6), a.Bounds.Y, a.Bounds.Width - S(10), a.Bounds.Height), ink, right ? TextFormatFlags.Right : TextFormatFlags.Left);
                if (sel && l.Focused && a.ColumnIndex == 0) using (var b = new SolidBrush(Ui.Blue)) a.Graphics.FillRectangle(b, a.Bounds.X, a.Bounds.Y + S(5), S(3), a.Bounds.Height - S(11));
            };
            l.DrawColumnHeader += (s, a) =>
            {
                using (var b = new SolidBrush(Color.White)) a.Graphics.FillRectangle(b, a.Bounds);
                using (var p = new Pen(Edge)) a.Graphics.DrawLine(p, a.Bounds.Left, a.Bounds.Bottom - 1, a.Bounds.Right, a.Bounds.Bottom - 1);
                Text(a.Graphics, a.Header.Text, head, new Rectangle(a.Bounds.X + S(6), a.Bounds.Y, a.Bounds.Width - S(7), a.Bounds.Height), Ui.Grey);
            };
        }
        const string LogoData = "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";
    }

    // The pages of a window without the tab control's own headers and grey frame (the left menu or a row of buttons chooses)
    public sealed class Pages : TabControl
    {
        public Pages() { TabStop = false; }   // (1.6.5: its headers can't be seen, so the keyboard must not stop on them)
        protected override void WndProc(ref Message m) { if (m.Msg == 0x1328 && !DesignMode) { m.Result = (IntPtr)1; return; } base.WndProc(ref m); }
        protected override void OnKeyDown(KeyEventArgs e) { if (e.Control && e.KeyCode == Keys.Tab) { e.Handled = true; return; } base.OnKeyDown(e); }
    }

    // Manual / Live as a switch (still a CheckBox: Space and the screen reader work as before)
    public sealed class LiveSwitch : CheckBox
    {
        float at = -1;
        public LiveSwitch() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); AutoSize = false; Size = S(104, 34); Cursor = Cursors.Hand; AccessibleName = "Live refresh"; }
        protected override void OnCheckedChanged(EventArgs e) { float from = at < 0 ? (Checked ? 1 : 0) : at, to = Checked ? 1 : 0; Motion.Go(this, "at", Motion.Normal, t => { at = from + (to - from) * t; Invalidate(); }); base.OnCheckedChanged(e); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.Clear(Parent == null ? Look.Page : Parent.BackColor); g.SmoothingMode = SmoothingMode.AntiAlias; var p = at < 0 ? (Checked ? 1 : 0) : at;
            var t = new Rectangle(S(4), Height / 2 - S(9), S(34), S(18)); Look.Fill(g, t, S(9), Motion.Mix(Color.FromArgb(127, 140, 160), Color.FromArgb(34, 160, 80), p));
            using (var b = new SolidBrush(Color.White)) g.FillEllipse(b, t.X + S(2) + (t.Width - S(18)) * p, t.Y + S(2), S(14), S(14));
            Look.Text(g, Checked ? "Live" : "Manual", Font, new Rectangle(t.Right + S(6), 0, Width - t.Right - S(6), Height - 1), Ui.Grey);
            if (Focused) Hands.Ring(g, new Rectangle(1, S(3), Width - 3, Height - S(7)), S(6), Ui.Blue);
        }
    }

    // A drawn part of Home that can be clicked and reached by keyboard (its places: LinkHits)
    public abstract class Drawn : Control
    {
        internal readonly LinkHits Hits = new LinkHits();
        protected Drawn() { SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true); Font = Look.F(9.5f); TabStop = true; BackColor = Look.Page; }
        protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); Hits.Move(this, e.Location); }
        protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); Hits.Leave(this); }
        protected override void OnMouseClick(MouseEventArgs e) { base.OnMouseClick(e); if (e.Button == MouseButtons.Left) Hits.Click(e.Location); }
        protected override bool IsInputKey(Keys k) { return k == Keys.Left || k == Keys.Right || k == Keys.Up || k == Keys.Down || k == Keys.Enter || base.IsInputKey(k); }
        protected override void OnKeyDown(KeyEventArgs e) { base.OnKeyDown(e); if (Hits.Key(this, e.KeyCode)) e.Handled = true; }
        protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); Hits.Tell(this); }
        protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
        protected override AccessibleObject CreateAccessibilityInstance() { return new DrawnLinks(this, Hits); }
        protected abstract void Paint_(Graphics g);
        protected override void OnPaint(PaintEventArgs e) { var g = e.Graphics; g.Clear(BackColor); g.SmoothingMode = SmoothingMode.AntiAlias; Hits.Clear(); Paint_(g); Hits.Frame(this, g); }
    }

    // The answer first: how the server is, in one sentence, with the next step beside it. Its colour says the same as its words.
    public sealed class Hero : Drawn
    {
        string title = "", sub = "", icon = Ico.Ok, act; Level level; bool grey; Action run;
        readonly Font big = Look.F(15f, true), low = Look.F(12f, true), small = Look.F(9.5f), strong = Look.F(9.75f, true);
        public Hero() { Height = Tall; }
        public int Tall { get { return S(64); } }
        public void Set(string t, string s, Level l, bool neutral, string button = null, Action click = null, string glyph = null)
        {
            title = t; sub = s; act = button; run = click; level = l; grey = neutral;
            icon = glyph ?? (neutral ? Ico.Server : l == Level.Problem ? Ico.Error : l == Level.Notice ? Ico.Warn : Ico.Ok); TabStop = act != null; AccessibleName = t; AccessibleDescription = s; Invalidate();
        }
        protected override void Paint_(Graphics g)
        {
            var c = Look.Of(level, grey); if (grey) c = Ui.Blue; 
            var m = new Rectangle(0, (Height - S(44)) / 2, S(44), S(44)); using (var b = new SolidBrush(c)) g.FillEllipse(b, m); Ico.Draw(g, icon, S(18f), m, Color.White);
            var bw = act == null ? 0 : TextRenderer.MeasureText(g, act, strong).Width + S(32); var w = Width - S(60) - S(4) - (bw > 0 ? bw + S(16) : 0); var fit = TextRenderer.MeasureText(g, title, big).Width <= w ? big : low;
            Look.Text(g, title, fit, new Rectangle(S(58), Height / 2 - S(28), w, S(32)), Ui.Ink); Look.Text(g, sub, small, new Rectangle(S(59), Height / 2 + S(3), w, S(22)), Ui.Grey);
            if (act == null) return;
            var br = new Rectangle(Width - bw - 1, Height / 2 - S(18), bw, S(36)); Look.Fill(g, br, S(6), Hits.IsOver(br) ? Color.FromArgb(62, 50, 184) : Ui.Blue); Look.Text(g, act, strong, br, Color.White, TextFormatFlags.HorizontalCenter); Hits.Add(br, new RowLink { Text = act, Act = run });
        }
    }

    // The four numbers of Home, each a way to its page: no box, the number and its word. Two by two when there is little room.
    public sealed class Numbers : Drawn
    {
        public sealed class One { public string Label = "", Value = "", Tip = ""; public Action Act; public Level Level; }
        List<One> items = new List<One>(); readonly Font big = Look.F(18f, true), mid = Look.F(13f, true), label = Look.F(9f);
        public int Need(int w) { return S(66) * (w < S(520) ? 2 : 1); }
        public void Set(IEnumerable<One> l) { items = l.ToList(); AccessibleName = "Today"; AccessibleDescription = string.Join("; ", items.Select(x => x.Value + " " + x.Label)); Invalidate(); }
        protected override void Paint_(Graphics g)
        {
            if (items.Count == 0) return; var cols = Width < S(520) ? 2 : items.Count; var w = Width / cols;
            for (var i = 0; i < items.Count; i++)
            {
                var o = items[i]; var r = new Rectangle(i % cols * w - S(10), i / cols * S(66), w - S(6) + (i % cols == 0 ? 0 : S(10)), S(62)); if (i % cols == 0) r = new Rectangle(0, r.Y, r.Width - S(10), r.Height); if (Hits.IsOver(r)) Look.Fill(g, r, S(6), Look.Side); var x = i % cols * w; var tw = r.Right - x - S(4);
                Look.Text(g, o.Value, TextRenderer.MeasureText(g, o.Value, big).Width <= tw ? big : mid, new Rectangle(x - S(4), r.Y + S(4), tw + S(4), S(34)), o.Level == Level.Ok ? Ui.Ink : Ui.Of(o.Level)); Look.Text(g, o.Label, label, new Rectangle(x - S(3), r.Y + S(38), tw + S(3), S(20)), Ui.Grey);
                if (o.Act != null) Hits.Add(r, new RowLink { Text = o.Value + " " + o.Label, Tip = o.Tip, Act = o.Act });
            }
        }
    }

    // (1.7.1) what uses the server, for Home: memory, processor and disk as rings, each in Ask My Model's part (orange), the rest (blue) and what is free,
    // with the figures beside it. The owner missed the comparison of 1.6 in the new window. A click opens what it is made of
    public sealed class ServerUse : Drawn
    {
        public sealed class Ring { public string Label = "", Used = "", Own = "", Rest = "", Free = ""; public double All = double.NaN, Mine = double.NaN; public Level Level; public Action Act; }
        public static readonly Color Rest = Color.FromArgb(129, 120, 226), Free = Color.FromArgb(222, 229, 238); static readonly Color OldRest = Color.FromArgb(150, 164, 184), OldOwn = Color.FromArgb(214, 186, 132);
        List<Ring> rings = new List<Ring>(); string foot = ""; bool old; float grown = 1; readonly Font head = Look.F(11f, true), pct = Look.F(14f, true), name = Look.F(9.75f, true), sub = Look.F(9f), tiny = Look.F(8.25f);
        public bool Has { get { return rings.Count > 0; } }
        public void Set(IEnumerable<Ring> r, string f, bool asLastChecked)
        {
            var had = Has; rings = r.ToList(); foot = f ?? ""; old = asLastChecked; TabStop = Has; AccessibleName = "Resource usage"; AccessibleDescription = string.Join("; ", rings.Select(Says)); Invalidate();
            if (Has && !had) Motion.Go(this, "grow", 500, t => { grown = t; Invalidate(); });   // (they fill once; a new reading just takes its place)
        }
        static string Says(Ring r) { return r.Label + ": " + (double.IsNaN(r.All) ? "not known" : Math.Round(r.All * 100) + "% used" + (r.Own.Length > 0 ? ", Ask My Model " + r.Own + ", the rest " + r.Rest : "") + ", free " + r.Free); }
        // three beside each other with the figures at the right of the ring (0); with less room under it (1), then without the names, which stand once below (3);
        // with little room one below the other (2)
        static int Form(int w) { return w >= S(740) ? 0 : w >= S(550) ? 1 : w >= S(370) ? 3 : 2; }
        public int Need(int w) { var f = Form(w); return S(36) + (f == 0 ? S(104) : f == 1 ? S(188) : f == 3 ? S(212) : 3 * S(108)); }
        protected override void Paint_(Graphics g)
        {
            if (!Has) return; Look.Text(g, "Resource usage", head, new Rectangle(-S(3), 0, Width, S(28)), Ui.Ink); if (foot.Length > 0) Look.Text(g, foot, tiny, new Rectangle(S(170), 0, Width - S(170), S(28)), Ui.Grey, TextFormatFlags.Right);
            var form = Form(Width); var names = form != 3; if (form == 3) form = 1; int cw = form == 2 ? Width : Width / rings.Count, ch = form == 0 ? S(104) : form == 1 ? S(188) : S(108), d = form == 0 ? S(76) : S(84); Func<double, double> lim = v => double.IsNaN(v) ? 0 : Math.Max(0, Math.Min(1, v));
            for (var i = 0; i < rings.Count; i++)
            {
                var r = rings[i]; var cell = form == 2 ? new Rectangle(0, S(34) + i * ch, Width - 1, ch - S(4)) : new Rectangle(i * cw, S(34), cw - (form == 0 ? S(4) : S(10)), ch - S(4)); if (r.Act != null && Hits.IsOver(cell)) Look.Fill(g, cell, S(8), Look.Side);
                var c = new Rectangle(form == 1 ? cell.X + (cell.Width - d) / 2 : cell.X + S(6), cell.Y + S(10), d, d); var known = !double.IsNaN(r.All); double all = lim(Math.Max(r.All, double.IsNaN(r.Mine) ? 0 : r.Mine)), mine = Math.Min(all, lim(r.Mine)); var pw = (float)S(11f); var full = r.Level != Level.Ok; var rest = old ? OldRest : full ? Ui.Of(r.Level) : Rest; var own = old ? OldOwn : Look.Gold;
                using (var p = new Pen(Free, pw)) g.DrawEllipse(p, c); if (known && all > 0) using (var p = new Pen(rest, pw)) g.DrawArc(p, c, -90, (float)Math.Max(4, all * 360 * grown));
                if (known && mine > 0) using (var p = new Pen(own, pw)) g.DrawArc(p, c, -90, (float)Math.Max(6, mine * 360 * grown));   // (a small part still shows)
                Look.Text(g, known ? Math.Round(all * 100) + "%" : "-", pct, new Rectangle(c.X, c.Y - S(6), c.Width, c.Height), full && !old ? Ui.Of(r.Level) : Ui.Ink, TextFormatFlags.HorizontalCenter); Look.Text(g, known ? "used" : "", tiny, new Rectangle(c.X, c.Y + S(14), c.Width, c.Height), Ui.Grey, TextFormatFlags.HorizontalCenter);
                int x = form == 1 ? cell.X + S(6) : c.Right + S(8), tw = cell.Right - S(2) - x, y = form == 1 ? c.Bottom + S(8) : cell.Y + S(6); if (form == 2) tw = Math.Min(tw, S(240)); Look.Text(g, r.Label, name, new Rectangle(x - S(3), y, tw, S(22)), Ui.Ink, form == 1 ? TextFormatFlags.HorizontalCenter : TextFormatFlags.Left);
                var lines = new List<Tuple<Color, string, string>>(); if (r.Own.Length > 0) { lines.Add(Tuple.Create(own, "Ask My Model", r.Own)); lines.Add(Tuple.Create(rest, "Other", r.Rest)); } else if (known) lines.Add(Tuple.Create(rest, "Used", r.Used)); if (known) lines.Add(Tuple.Create(Free, "Available", r.Free));
                y += S(24); foreach (var l in lines) { if (!names) { var lw = S(14) + Look.Long(l.Item3, name); var lx = cell.X + (cell.Width - lw) / 2; using (var b = new SolidBrush(l.Item1)) g.FillEllipse(b, lx, y + S(6), S(9), S(9)); Look.Text(g, l.Item3, name, new Rectangle(lx + S(12), y, lw, S(20)), Ui.Ink); y += S(20); continue; } using (var b = new SolidBrush(l.Item1)) g.FillEllipse(b, x, y + S(6), S(9), S(9)); var vw = Look.Long(l.Item3, name); Look.Text(g, l.Item2, sub, new Rectangle(x + S(13), y, tw - vw - S(16), S(20)), Ui.Grey); Look.Text(g, l.Item3, name, new Rectangle(x + tw - vw - S(2), y, vw + S(4), S(20)), Ui.Ink); y += S(20); }
                if (r.Act != null) Hits.Add(cell, new RowLink { Text = Says(r), Tip = "What it is made of", Quiet = true, Act = r.Act });
            }
            if (names) return; var kx = S(4); foreach (var k in new[] { Tuple.Create(old ? OldOwn : Look.Gold, "Ask My Model"), Tuple.Create(old ? OldRest : Rest, "Other"), Tuple.Create(Free, "Available") }) { using (var b = new SolidBrush(k.Item1)) g.FillEllipse(b, kx, S(34) + ch + S(5), S(9), S(9)); var kw = Look.Long(k.Item2, sub); Look.Text(g, k.Item2, sub, new Rectangle(kx + S(13), S(34) + ch - S(1), kw + S(4), S(20)), Ui.Grey); kx += kw + S(32); }
        }
    }

    // Questions per day as bars (the counts of the table under it, nothing else).
    public sealed class DayBars : Control
    {
        List<Tuple<string, int, int>> days = new List<Tuple<string, int, int>>(); readonly Font small = Look.F(8.25f), head = Look.F(9.75f, true); float grown = 1;
        static readonly Color Not = Color.FromArgb(200, 195, 245);
        public DayBars() { TabStop = false; SetStyle(ControlStyles.OptimizedDoubleBuffer | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.ResizeRedraw, true); BackColor = Color.White; Height = S(134); AccessibleName = "Questions per day"; }
        // (day as shown, questions, answered), oldest first
        public void Set(IEnumerable<Tuple<string, int, int>> d) { days = d.ToList(); AccessibleDescription = string.Join("; ", days.Select(x => x.Item1 + ": " + x.Item2)); if (days.Count > 0) Motion.Go(this, "grow", Motion.Slow, t => { grown = t; Invalidate(); }); Invalidate(); }
        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.Clear(BackColor); g.SmoothingMode = SmoothingMode.AntiAlias; Look.Text(g, "Questions per day", head, R(2, 0, 200, 22), Ui.Ink); var lx = S(4) + TextRenderer.MeasureText(g, "Questions per day", head).Width + S(12);
            foreach (var k in new[] { Tuple.Create(Ui.Blue, "answered"), Tuple.Create(Not, "not answered") }) { using (var b = new SolidBrush(k.Item1)) g.FillEllipse(b, lx, S(8), S(8), S(8)); var kw = TextRenderer.MeasureText(g, k.Item2, small).Width; Look.Text(g, k.Item2, small, new Rectangle(lx + S(11), 0, kw + S(4), S(22)), Ui.Grey); lx += S(11) + kw + S(14); }
            if (days.Count == 0) { Look.Text(g, "Select Load to see them.", small, new Rectangle(S(2), S(40), Width, S(22)), Ui.Grey); return; }
            int max = Math.Max(1, days.Max(x => x.Item2)), h = Height - S(66); var w = Math.Min(S(64f), (Width - 4) / (double)days.Count); var every = Math.Max(1, (int)Math.Ceiling(S(50) / w));
            for (var i = 0; i < days.Count; i++)
            {
                var d = days[i]; int x = 2 + (int)(i * w), bw = Math.Max(3, (int)(w * 0.66)), all = (int)Math.Round(h * grown * d.Item2 / (double)max), ok = (int)Math.Round(h * grown * d.Item3 / (double)max), y = S(44) + h;
                using (var b = new SolidBrush(Not)) g.FillRectangle(b, x, y - all, bw, all); using (var b = new SolidBrush(Ui.Blue)) g.FillRectangle(b, x, y - ok, bw, ok); using (var p = new Pen(Ui.Line)) g.DrawLine(p, x, y, x + (int)w, y);
                if (bw >= S(22) && all > 0) Look.Text(g, d.Item2.ToString(), small, new Rectangle(x - S(6), y - all - S(15), bw + S(12), S(14)), Ui.Grey, TextFormatFlags.HorizontalCenter); if (i % every == 0) Look.Text(g, d.Item1, small, new Rectangle(x - 1, y + S(2), (int)(w * every) + S(4), S(16)), Ui.Grey);
            }
        }
    }
}
