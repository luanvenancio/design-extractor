// The Windows app: a window of its own around the interface (WebView2, which comes with Windows), and
// the server it needs, started and stopped with it. Built by desktop/build.mjs.
//
// What is where: this program's folder holds only the program. Everything of the person's is in
// %LOCALAPPDATA%\DesignExtractor (or DESIGN_EXTRACTOR_HOME): library\, profile\ (the web view's), state\.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Collections.Generic;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Drawing.Drawing2D;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program {
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int RegisterWindowMessage(string name);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int pid);
  /** Sent to a window that is open already, by a second start. */
  public static int Come;

  public static string Root = Path.GetFullPath(Environment.GetEnvironmentVariable("DESIGN_EXTRACTOR_HOME") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "DesignExtractor"));

  [STAThread] static void Main() {
    SetProcessDpiAwarenessContext(new IntPtr(-4));
    Application.EnableVisualStyles();
    var name = "DesignExtractor " + Root.ToLowerInvariant().Replace('\\', '/');
    Come = RegisterWindowMessage(name);
    bool first;
    // one window per library: a second start brings the first one forward
    using (new Mutex(true, name, out first)) {
      if (!first) { AllowSetForegroundWindow(-1); PostMessage(new IntPtr(0xFFFF), Come, IntPtr.Zero, IntPtr.Zero); return; }
      Application.Run(new Shell());
    }
  }
}

class Shell : Form {
  [StructLayout(LayoutKind.Sequential)] struct Margins { public int L, R, T, B; }
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
  [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr h, ref Margins m);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int a, ref int v, int s);
  [DllImport("user32.dll")] static extern bool RegisterHotKey(IntPtr h, int id, uint mod, uint vk);
  [DllImport("user32.dll")] static extern bool ReleaseCapture();
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, int m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int how);
  static int Frame { get { return GetSystemMetrics(33) + GetSystemMetrics(92); } }
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("kernel32.dll")] static extern bool AttachConsole(uint pid);
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll")] static extern bool SetConsoleCtrlHandler(IntPtr h, bool add);
  [DllImport("kernel32.dll")] static extern bool GenerateConsoleCtrlEvent(uint e, uint group);

  const int FirstPort = 47390, Ports = 20;
  readonly string home = Path.GetDirectoryName(Application.ExecutablePath);
  readonly Setup engine = new Setup(Path.GetDirectoryName(Application.ExecutablePath), Program.Root);
  readonly string library = Path.Combine(Program.Root, "library");
  int port;
  bool shared;          // the server was running already: not ours to stop
  readonly DateTime born = Process.GetCurrentProcess().StartTime;
  WebView2 view;
  readonly Task<CoreWebView2Environment> web;
  Image last;           // the window as it was left, shown until the live one is ready
  Cover cover;
  Process server;       // only when this window started it
  readonly TaskCompletionSource<bool> chosen = new TaskCompletionSource<bool>();
  volatile bool up, closing;
  bool clean, ready;
  string log = "";

  class Cover : Control {
    public Image Shot;
    public bool Gone;
    [DllImport("gdi32.dll")] public static extern bool PatBlt(IntPtr dc, int x, int y, int w, int h, uint op);
    // GDI's black has no alpha, which is what lets the glass behind the window through
    public static void Glass(Graphics g, Size s) { var dc = g.GetHdc(); PatBlt(dc, 0, 0, s.Width, s.Height, 0x42); g.ReleaseHdc(dc); }
    public Cover() { SetStyle(ControlStyles.ResizeRedraw | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.Opaque, true); }
    protected override void OnPaint(PaintEventArgs e) {
      if (Gone) { Glass(e.Graphics, Size); return; }
      if (Shot != null) { e.Graphics.Clear(Color.FromArgb(22, 22, 22)); e.Graphics.DrawImage(Shot, 0, 0, Shot.Width, Shot.Height); return; }
      // the very first start has no picture yet: the shapes of what is coming, where it will be
      var g = e.Graphics;
      float k = g.DpiX / 96f;
      g.Clear(Color.FromArgb(38, 38, 38));
      g.SmoothingMode = SmoothingMode.AntiAlias;
      Fill(g, Color.FromArgb(23, 23, 23), 6 * k, 40 * k, Width - 12 * k, Height - 46 * k, 10 * k);
      using (var f = new Font("Segoe UI Semibold", 13 * k, GraphicsUnit.Pixel)) using (var b = new SolidBrush(Color.FromArgb(235, 235, 235))) g.DrawString("Design Extractor", f, b, 11 * k, 11 * k);
      Fill(g, Color.FromArgb(38, 38, 38), Width / 2f - 180 * k, Height - 68 * k, 360 * k, 46 * k, 12 * k);
    }
    static void Fill(Graphics g, Color c, float x, float y, float w, float h, float r) {
      using (var p = new GraphicsPath()) using (var b = new SolidBrush(c)) {
        p.AddArc(x, y, 2 * r, 2 * r, 180, 90); p.AddArc(x + w - 2 * r, y, 2 * r, 2 * r, 270, 90);
        p.AddArc(x + w - 2 * r, y + h - 2 * r, 2 * r, 2 * r, 0, 90); p.AddArc(x, y + h - 2 * r, 2 * r, 2 * r, 90, 90);
        p.CloseFigure();
        g.FillPath(b, p);
      }
    }
  }

  string Origin { get { return "http://localhost:" + port; } }
  string Data(string f) { return Path.Combine(Program.Root, "state", f); }
  int Ms() { return (int)(DateTime.Now - born).TotalMilliseconds; }
  void Mark(string what) { log += what + " " + Ms() + " ms\r\n"; }

  public Shell() {
    Directory.CreateDirectory(Path.Combine(Program.Root, "state"));
    Directory.CreateDirectory(library);
    Text = "Design Extractor";
    try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
    BackColor = Color.Black;
    StartPosition = FormStartPosition.Manual;
    MinimumSize = new Size(720, 480);
    var a = Screen.PrimaryScreen.WorkingArea;
    Bounds = new Rectangle(a.X + a.Width / 12, a.Y + a.Height / 16, a.Width * 10 / 12, a.Height * 14 / 16);
    try {
      var p = File.ReadAllText(Data("window.txt")).Split(',');
      var b = new Rectangle(int.Parse(p[0]), int.Parse(p[1]), int.Parse(p[2]), int.Parse(p[3]));
      foreach (var s in Screen.AllScreens) if (s.WorkingArea.IntersectsWith(b)) { Bounds = b; break; }
      if (p[4] == "1") WindowState = FormWindowState.Maximized;
    } catch { }
    normal = Bounds;
    try { last = Image.FromStream(new MemoryStream(File.ReadAllBytes(Data("last.png")))); } catch { }
    cover = new Cover { Dock = DockStyle.Fill, Shot = last };
    Controls.Add(cover);
    // the server and the web view take the longest, so both are under way before the window is drawn
    Task.Run((Action)Engine);
    web = CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Root, "profile"));
    Shown += async (s, e) => {
      Mark("window");
      try { await Start(); }
      catch (WebView2RuntimeNotFoundException) { Fail("Design Extractor needs Microsoft Edge WebView2, which is missing on this computer. Run the installer again to add it."); }
      catch (Exception x) { Fail("Design Extractor could not open its window.\r\n\r\n" + x.Message); }
    };
    FormClosing += OnLeave;
  }

  protected override void OnHandleCreated(EventArgs e) {
    base.OnHandleCreated(e);
    int on = 1, acrylic = 3;
    DwmSetWindowAttribute(Handle, 20, ref on, 4);
    DwmSetWindowAttribute(Handle, 38, ref acrylic, 4);
    var m = new Margins { L = -1, R = -1, T = -1, B = -1 };
    DwmExtendFrameIntoClientArea(Handle, ref m);
    RegisterHotKey(Handle, 1, 0x4000 | 2 | 4, 0x20); // Ctrl+Shift+Space
  }

  protected override void OnPaintBackground(PaintEventArgs e) { Cover.Glass(e.Graphics, ClientSize); }

  // no system buttons under ours, but the window can still be minimised, maximised and snapped
  protected override CreateParams CreateParams { get { var p = base.CreateParams; p.Style = (p.Style & ~0x80000) | 0x20000 | 0x10000; return p; } }
  // Windows Forms adds a title bar's height when it restores a window; there is none here
  Rectangle normal;
  protected override void OnResizeEnd(EventArgs e) { base.OnResizeEnd(e); if (WindowState == FormWindowState.Normal) normal = Bounds; }
  protected override void SetBoundsCore(int x, int y, int w, int h, BoundsSpecified s) {
    if (w == normal.Width && h == normal.Height + SystemInformation.CaptionHeight + Frame) h = normal.Height;
    base.SetBoundsCore(x, y, w, h, s);
  }

  protected override void WndProc(ref Message m) {
    if (m.Msg == 0x83 && m.WParam != IntPtr.Zero) { // no title bar; edges and snapping stay the system's
      var r = (Rect)Marshal.PtrToStructure(m.LParam, typeof(Rect));
      int top = r.T;
      base.WndProc(ref m);
      r = (Rect)Marshal.PtrToStructure(m.LParam, typeof(Rect));
      r.T = top + (IsZoomed(Handle) ? Frame : 0);
      Marshal.StructureToPtr(r, m.LParam, false);
      return;
    }
    if (m.Msg == 0x312 || (Program.Come != 0 && m.Msg == Program.Come)) { Summon(); return; }
    base.WndProc(ref m);
  }

  void Summon() {
    if (WindowState == FormWindowState.Minimized) ShowWindow(Handle, 9);
    SetForegroundWindow(Handle);
    if (view == null) return;
    view.Focus();
    Post("summon");
  }

  void Fail(string what) {
    if (closing) return;
    MessageBox.Show(this, what, "Design Extractor", MessageBoxButtons.OK, MessageBoxIcon.Error);
    ready = false;
    Close();
  }

  void Post(string what) { if (view != null && view.CoreWebView2 != null) view.CoreWebView2.PostWebMessageAsString(what); }

  /** Whether nothing listens there. Asking by connecting would take Windows seconds to say no. */
  static bool Free(int p) {
    try { var l = new TcpListener(IPAddress.Loopback, p) { ExclusiveAddressUse = true }; l.Start(); l.Stop(); return true; } catch { return false; }
  }

  /** Whether it is our own server, with this very library: another window's, or one that was left running. */
  bool Ours(int p) {
    try {
      var r = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + p + "/api/app");
      r.Timeout = 1500; r.Proxy = null;
      using (var a = r.GetResponse()) using (var t = new StreamReader(a.GetResponseStream())) {
        var said = t.ReadToEnd().Replace("\\\\", "\\");
        return said.Contains("\"design-extractor\"") && said.IndexOf(library + "\"", StringComparison.OrdinalIgnoreCase) >= 0;
      }
    } catch { return false; }
  }

  /** Finds a port and starts the server on it, and again if it is lost. */
  void Engine() {
    for (int p = FirstPort; p < FirstPort + Ports; p++) {
      if (Free(p)) { port = p; break; }
      if (Ours(p)) { port = p; shared = true; break; }
    }
    if (port == 0) { chosen.TrySetException(new Exception("No free port between " + FirstPort + " and " + (FirstPort + Ports - 1) + ".")); return; }
    chosen.TrySetResult(true);
    if (shared) { Up(); return; }
    if (!GetEngine()) return;
    SetConsoleCtrlHandler(IntPtr.Zero, false);
    var starts = new List<DateTime>();
    while (!closing) {
      starts.Add(DateTime.Now);
      string said = Serve();
      if (closing) return;
      starts.RemoveAll(t => DateTime.Now - t > TimeSpan.FromMinutes(1));
      if (starts.Count >= 3) { BeginInvoke((Action)(() => Fail("The library could not be opened.\r\n\r\n" + said + "\r\n\r\nThe full log is in " + Data("server.log")))); return; }
      Thread.Sleep(300);
    }
  }

  /** The first start fetches what the server runs on, and the page says how far it is. False when the window was closed first. */
  bool GetEngine() {
    if (engine.Present) return true;
    int wait = 3000;
    while (!closing) {
      var run = Task.Run((Action)engine.Run);
      while (!closing && !run.IsCompleted) { Tell("setup:" + engine.Done + "/" + engine.Total); Thread.Sleep(120); }
      if (closing) return false;
      if (!run.IsFaulted) { Mark("engine"); return true; }
      log += "engine: " + run.Exception.GetBaseException().Message + "\r\n";
      try { File.WriteAllText(Data("setup.log"), log); } catch { }
      // tried again by itself, or at once when the person asks
      Tell("setup:stopped");
      again.WaitOne(wait);
      wait = Math.Min(60000, wait * 2);
    }
    return false;
  }
  readonly AutoResetEvent again = new AutoResetEvent(false);
  void Tell(string what) { if (IsHandleCreated && !closing) try { BeginInvoke((Action)(() => Post(what))); } catch { } }

  void Up() { up = true; Mark("server"); while (!IsHandleCreated && !closing) Thread.Sleep(5); if (!closing) BeginInvoke((Action)(() => Post("up"))); }

  /** Runs the server until it ends. Returns the last thing it had to say. */
  string Serve() {
    var i = new ProcessStartInfo(Path.Combine(engine.Dir, "bun.exe"), "\"" + Path.Combine(home, "server.js") + "\"") { WorkingDirectory = home, UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
    var e = i.EnvironmentVariables;
    e["NODE_PATH"] = Path.Combine(engine.Dir, "node_modules");
    e["PORT"] = port.ToString(); e["HOST"] = "127.0.0.1"; e["DATA_DIR"] = library; e["LOG_LEVEL"] = "info"; e["CAPTURE_RUNNER"] = Path.Combine(home, "capture-runner.mjs");
    string last = "";
    try {
      using (var file = new StreamWriter(new FileStream(Data("server.log"), FileMode.Create, FileAccess.Write, FileShare.Read)) { AutoFlush = true }) {
        var p = new Process { StartInfo = i };
        DataReceivedEventHandler line = (s, a) => {
          if (string.IsNullOrEmpty(a.Data)) return;
          lock (file) { last = a.Data; try { file.WriteLine(a.Data); } catch { } }
          if (!up && a.Data.Contains("Design Extractor on ")) { Up(); engine.Tidy(); }
        };
        p.OutputDataReceived += line; p.ErrorDataReceived += line;
        p.Start();
        Lifeline(p);
        server = p;
        p.BeginOutputReadLine(); p.BeginErrorReadLine();
        p.WaitForExit();
      }
    } catch (Exception x) { last = x.Message; }
    up = false;
    return last.Length > 400 ? last.Substring(0, 400) : last;
  }

  // the server goes with this window even if the window is killed
  [DllImport("kernel32.dll")] static extern IntPtr CreateJobObject(IntPtr a, string name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, int size);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  static IntPtr job;
  static void Lifeline(Process p) {
    if (job == IntPtr.Zero) {
      job = CreateJobObject(IntPtr.Zero, null);
      var info = Marshal.AllocHGlobal(144); // JOBOBJECT_EXTENDED_LIMIT_INFORMATION, 64 bit
      for (int i = 0; i < 144; i++) Marshal.WriteByte(info, i, 0);
      Marshal.WriteInt32(info, 16, 0x2000); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
      SetInformationJobObject(job, 9, info, 144);
      Marshal.FreeHGlobal(info);
    }
    AssignProcessToJobObject(job, p.Handle);
  }

  async Task Start() {
    var env = await web;
    view = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Transparent };
    Controls.Add(view);
    cover.BringToFront();
    await view.EnsureCoreWebView2Async(env);
    var w = view.CoreWebView2;
    w.Settings.IsNonClientRegionSupportEnabled = true;
    w.Settings.AreDefaultContextMenusEnabled = false;
    w.Settings.IsStatusBarEnabled = false;
    w.Settings.IsZoomControlEnabled = false;
    w.Settings.AreBrowserAcceleratorKeysEnabled = false;
    w.Settings.IsSwipeNavigationEnabled = false;
    // the interface comes from disk, so it does not wait for the server
    await chosen.Task;
    w.AddWebResourceRequestedFilter(Origin + "/*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
    w.WebResourceRequested += (s, e) => {
      var path = new Uri(e.Request.Uri).AbsolutePath;
      if (path != "/" && !path.StartsWith("/assets/")) return;
      var file = Path.Combine(home, "public", path == "/" ? "index.html" : path.Substring(1).Replace('/', '\\'));
      if (!File.Exists(file)) return;
      string x = Path.GetExtension(file), t = x == ".js" ? "text/javascript" : x == ".css" ? "text/css" : x == ".html" ? "text/html; charset=utf-8" : x == ".woff2" ? "font/woff2" : "application/octet-stream";
      e.Response = env.CreateWebResourceResponse(new MemoryStream(File.ReadAllBytes(file)), 200, "OK", "Content-Type: " + t);
    };
    w.NewWindowRequested += (s, e) => { e.Handled = true; if (e.Uri.StartsWith("http://") || e.Uri.StartsWith("https://")) Process.Start(e.Uri); };
    w.WebMessageReceived += OnMessage;
    var css = File.ReadAllText(Path.Combine(home, "window.css"));
    var js = File.ReadAllText(Path.Combine(home, "window.js"));
    await w.AddScriptToExecuteOnDocumentCreatedAsync("if (window.top === window) {const SETUP = " + (engine.Present ? "false" : "true") + ", PICTURE = " + (last != null ? "true" : "false") + ", CSS = " + Quote(css) + ";\n" + js + "\n}");
    Mark("webview");
    w.Navigate(Origin + "/");
    var give = Task.Delay(8000).ContinueWith(_ => { if (!closing) BeginInvoke((Action)Reveal); });
    Resize += (s, e) => Post(WindowState == FormWindowState.Maximized ? "max" : "normal");
    Activated += (s, e) => { Post("focus"); view.Focus(); };
    Deactivate += (s, e) => Post("blur");
  }

  static string Quote(string s) { return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "\\n") + "\""; }

  void Reveal() {
    if (ready) return;
    ready = true;
    Mark("live");
    // the picture is wiped before it goes, or it would show through the glass; the live view is under it
    cover.Gone = true;
    view.BringToFront();
    cover.Refresh();
    view.Focus();
    File.WriteAllText(Data("timings.txt"), log);
  }

  void OnMessage(object s, CoreWebView2WebMessageReceivedEventArgs e) {
    var m = e.TryGetWebMessageAsString();
    if (m == "hello") { Post(up ? "up" : "down"); Post(WindowState == FormWindowState.Maximized ? "max" : "normal"); }
    else if (m == "ready") Reveal();
    else if (m == "clean") clean = true;
    else if (m == "busy") clean = false;
    else if (m == "again") again.Set();
    else if (m == "min") WindowState = FormWindowState.Minimized;
    else if (m == "max") WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    else if (m == "close") Close();
    else if (m == "top") { ReleaseCapture(); SendMessage(Handle, 0xA1, new IntPtr(12), IntPtr.Zero); }
  }

  async void OnLeave(object s, FormClosingEventArgs e) {
    if (closing) return;
    closing = true;
    e.Cancel = true;
    var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
    File.WriteAllText(Data("window.txt"), string.Join(",", b.X, b.Y, b.Width, b.Height, WindowState == FormWindowState.Maximized ? 1 : 0));
    if (clean && ready && WindowState != FormWindowState.Minimized) {
      try {
        var shot = new MemoryStream();
        var t = view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, shot);
        if (await Task.WhenAny(t, Task.Delay(500)) == t) { await t; File.WriteAllBytes(Data("last.png"), shot.ToArray()); }
      } catch { }
    }
    Hide();
    if (server != null && !shared && !server.HasExited) {
      // the server's own Ctrl+C: it finishes writing and closes its browser
      FreeConsole();
      if (AttachConsole((uint)server.Id)) { SetConsoleCtrlHandler(IntPtr.Zero, true); GenerateConsoleCtrlEvent(0, 0); }
      await Task.Run(() => { if (!server.WaitForExit(8000)) Process.Start(new ProcessStartInfo("taskkill", "/T /F /PID " + server.Id) { CreateNoWindow = true, UseShellExecute = false }).WaitForExit(); });
    }
    Close();
  }
}
