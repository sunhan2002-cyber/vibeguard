# Test helper, Windows only. isolation-check.mjs runs it on the browsers it started itself, after putting fake keys in their environment.
# For each process whose command line contains the given text, prints the NAMES of environment variables whose value contains the mark.
# It never prints values. ASCII only on purpose: Windows PowerShell 5.1 misreads Korean comments in files without a BOM.
param([string]$CommandLinePart, [string]$Mark)
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class ProcessEnv {
  [StructLayout(LayoutKind.Sequential)] struct Info { public IntPtr a, Peb, b, c, d, e; }
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr process, int kind, ref Info info, int size, out int read);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(int access, bool inherit, int id);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr process, IntPtr at, byte[] into, IntPtr size, out IntPtr read);
  static byte[] Read(IntPtr process, long at, long size) { var bytes = new byte[size]; IntPtr read; ReadProcessMemory(process, (IntPtr)at, bytes, (IntPtr)size, out read); return bytes; }
  static long Number(IntPtr process, long at) { return BitConverter.ToInt64(Read(process, at, 8), 0); }
  public static string Of(int id) {
    var process = OpenProcess(0x410, false, id); var info = new Info(); int read;
    if (process == IntPtr.Zero || NtQueryInformationProcess(process, 0, ref info, Marshal.SizeOf(info), out read) != 0) return null;
    long parameters = Number(process, (long)info.Peb + 0x20), size = Number(process, parameters + 0x3F0);
    return size <= 0 || size > 1000000 ? null : Encoding.Unicode.GetString(Read(process, Number(process, parameters + 0x80), size));
  }
}
"@
$found = foreach ($process in Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*$CommandLinePart*" -and $_.ProcessId -ne $PID }) {
  $all = [ProcessEnv]::Of($process.ProcessId)
  $names = @("$all" -split [char]0 | Where-Object { $_ -like "*$Mark*" } | ForEach-Object { ($_ -split '=')[0] })
  [pscustomobject]@{ kind = $(if ($process.CommandLine -match '--type=([\w-]+)') { $Matches[1] } else { 'browser' }); readable = $null -ne $all; names = $names }
}
ConvertTo-Json -Compress -Depth 3 @($found)
