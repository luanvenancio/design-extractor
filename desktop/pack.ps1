# Compresses one file with the strongest compression Windows has built in (LZMS), for desktop/build.mjs.
param([Parameter(Mandatory)][string]$from, [Parameter(Mandatory)][string]$to)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.ComponentModel; using System.IO; using System.Runtime.InteropServices;
public static class Lzms {
  [DllImport("cabinet.dll", SetLastError = true)] static extern bool CreateCompressor(uint a, IntPtr r, out IntPtr h);
  [DllImport("cabinet.dll", SetLastError = true)] static extern bool SetCompressorInformation(IntPtr h, int kind, ref uint value, IntPtr size);
  [DllImport("cabinet.dll", SetLastError = true)] static extern bool Compress(IntPtr h, byte[] d, IntPtr n, byte[] o, IntPtr m, out IntPtr c);
  public static void Pack(string from, string to) {
    var data = File.ReadAllBytes(from); IntPtr h, n; uint block = 64 << 20;
    if (!CreateCompressor(5, IntPtr.Zero, out h) || !SetCompressorInformation(h, 1, ref block, (IntPtr)4)) throw new Win32Exception();
    var o = new byte[data.Length + 4096];
    if (!Compress(h, data, (IntPtr)data.Length, o, (IntPtr)o.Length, out n)) throw new Win32Exception();
    using (var f = File.Create(to)) f.Write(o, 0, (int)n);
  }
}
"@
[Lzms]::Pack($from, $to)
