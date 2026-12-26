// Gets the engine: the programs the server runs on (engine.json says which). They are 50 times the size of
// the window and change rarely, so they are fetched by the window itself, while it can be used already, and
// an update that does not change them has nothing to fetch.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

class Setup {
  public class Part { public string name = null; public string to = null; public long size = 0; public string sha256 = null; }
  public class Manifest { public string id = null; public string from = null; public Part[] parts = null; }

  const int Connections = 4;
  const long WorthSplitting = 4000000;
  static readonly int[] Waits = { 500, 1000, 2000, 4000, 8000 };

  readonly Manifest engine;
  readonly string all, from, work;
  /** Where the engine is, once it is there. */
  public readonly string Dir;
  long done;
  public long Total { get; private set; }
  public long Done { get { return Interlocked.Read(ref done); } }

  public Setup(string app, string root) {
    engine = new JavaScriptSerializer().Deserialize<Manifest>(File.ReadAllText(Path.Combine(app, "engine.json")));
    all = Path.Combine(root, "engine");
    Dir = Path.Combine(all, engine.id);
    work = Path.Combine(all, engine.id + ".part");
    foreach (var p in engine.parts) Total += p.size;
    // where the installer came from, for tests; remembered, as setting up may take more than one start
    var given = Path.Combine(all, "from.txt");
    var said = Environment.GetEnvironmentVariable("DESIGN_EXTRACTOR_FROM");
    if (!string.IsNullOrEmpty(said)) { if (!said.StartsWith("http")) said = Path.GetFullPath(said); Directory.CreateDirectory(all); File.WriteAllText(given, said); }
    from = File.Exists(given) ? File.ReadAllText(given).Trim().TrimEnd('/', '\\') : engine.from;
  }

  /** The folder gets its name in one step, once everything is in it. */
  public bool Present { get { return Directory.Exists(Dir); } }

  /** Fetches and unpacks what is missing, carrying on from where an earlier attempt stopped. Throws when it cannot. */
  public void Run() {
    if (Present) return;
    ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
    ServicePointManager.DefaultConnectionLimit = 2 * Connections;
    Directory.CreateDirectory(work);
    Interlocked.Exchange(ref done, 0);
    var ready = Path.Combine(work, "ready");
    if (Directory.Exists(ready)) Directory.Delete(ready, true);
    Directory.CreateDirectory(ready);
    // the parts at the same time, each unpacked as soon as it is here
    var tasks = new List<Task>();
    foreach (var p in engine.parts) { var part = p; tasks.Add(Task.Run(() => Unpack(part, Fetch(part), ready))); }
    try { Task.WaitAll(tasks.ToArray()); } catch (AggregateException e) { throw e.Flatten().InnerException; }
    Directory.Move(ready, Dir);
    GC.Collect();
  }

  /** Removes what earlier versions used. Only once this one runs: until then there may be a way back. */
  public void Tidy() {
    try { foreach (var d in Directory.GetDirectories(all)) if (d != Dir) Directory.Delete(d, true); } catch { }
  }

  // ---------- getting

  byte[] Fetch(Part p) {
    if (!from.StartsWith("http")) { var bytes = File.ReadAllBytes(Path.Combine(from, p.name)); Check(p, bytes); Interlocked.Add(ref done, bytes.Length); return bytes; }
    for (int tries = 0; ; tries++) {
      int n = p.size > WorthSplitting ? Connections : 1;
      var pieces = new Task[n];
      for (int i = 0; i < n; i++) { long a = p.size * i / n, b = p.size * (i + 1) / n; var file = Path.Combine(work, p.name + "." + i); pieces[i] = Task.Run(() => Piece(from + "/" + p.name, file, a, b)); }
      try { Task.WaitAll(pieces); } catch (AggregateException e) { throw e.Flatten().InnerException; }
      var whole = new byte[p.size];
      for (int i = 0; i < n; i++) File.ReadAllBytes(Path.Combine(work, p.name + "." + i)).CopyTo(whole, p.size * i / n);
      try { Check(p, whole); return whole; }
      catch (InvalidDataException) {
        // starting again is the only way on, and once is enough to tell an accident from a wrong file
        for (int i = 0; i < n; i++) File.Delete(Path.Combine(work, p.name + "." + i));
        Interlocked.Add(ref done, -p.size);
        if (tries > 0) throw;
      }
    }
  }

  static void Check(Part p, byte[] bytes) {
    using (var sha = SHA256.Create()) if (BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-", "").ToLowerInvariant() != p.sha256) throw new InvalidDataException(p.name + " is not the expected file");
  }

  /** Bytes a to b of an address into a file, over as many connections as it takes. */
  void Piece(string url, string file, long a, long b) {
    long have = File.Exists(file) ? new FileInfo(file).Length : 0;
    if (have > b - a) { File.Delete(file); have = 0; }
    Interlocked.Add(ref done, have);
    int failures = 0;
    while (have < b - a) {
      long before = have;
      try {
        var r = (HttpWebRequest)WebRequest.Create(url);
        r.UserAgent = "DesignExtractor"; r.Timeout = 20000; r.ReadWriteTimeout = 20000;
        r.AddRange(a + have, b - 1);
        using (var answer = (HttpWebResponse)r.GetResponse()) {
          if (answer.StatusCode != HttpStatusCode.PartialContent && (a + have > 0 || answer.ContentLength > b)) throw new IOException("The server sent the whole file instead of a part of it");
          using (var s = answer.GetResponseStream()) using (var f = new FileStream(file, FileMode.Append)) {
            var buffer = new byte[65536];
            for (int n; have < b - a && (n = s.Read(buffer, 0, (int)Math.Min(buffer.Length, b - a - have))) > 0; ) { f.Write(buffer, 0, n); have += n; Interlocked.Add(ref done, n); }
          }
        }
        if (have < b - a) throw new IOException("The connection ended early");
      } catch (Exception) {
        failures = have > before ? 0 : failures + 1;
        if (failures >= Waits.Length) throw;
        Thread.Sleep(Waits[failures]);
      }
    }
  }

  // ---------- unpacking, with the compression that is part of Windows

  [DllImport("cabinet.dll", SetLastError = true)] static extern bool CreateDecompressor(uint algorithm, IntPtr allocation, out IntPtr handle);
  [DllImport("cabinet.dll", SetLastError = true)] static extern bool Decompress(IntPtr handle, byte[] data, IntPtr size, byte[] to, IntPtr room, out IntPtr length);
  [DllImport("cabinet.dll")] static extern bool CloseDecompressor(IntPtr handle);
  const uint Lzms = 5;

  static byte[] Expand(byte[] packed) {
    IntPtr h, n;
    if (!CreateDecompressor(Lzms, IntPtr.Zero, out h)) throw new System.ComponentModel.Win32Exception();
    try {
      Decompress(h, packed, (IntPtr)packed.Length, null, IntPtr.Zero, out n); // only says how much room it needs
      var to = new byte[(long)n];
      if (!Decompress(h, packed, (IntPtr)packed.Length, to, n, out n)) throw new System.ComponentModel.Win32Exception();
      return to;
    } finally { CloseDecompressor(h); }
  }

  /** A part is one file, or a tar of many. */
  static void Unpack(Part p, byte[] packed, string dir) {
    var bytes = Expand(packed);
    if (p.to != null) { File.WriteAllBytes(Path.Combine(dir, p.to), bytes); return; }
    var i = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "tar.exe"), "-xf - -C \"" + dir + "\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true };
    using (var t = Process.Start(i)) {
      t.StandardInput.BaseStream.Write(bytes, 0, bytes.Length);
      t.StandardInput.Close();
      t.WaitForExit();
      if (t.ExitCode != 0) throw new IOException("The engine could not be unpacked");
    }
  }
}
