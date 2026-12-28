# Test helper, Windows only. Reads the windows of one process through Windows UI Automation,
# the way screen readers and remote-control programs do. It only reads and changes nothing.
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File screen-reader.ps1 -ProcessId 1234
# ASCII only on purpose: Windows PowerShell 5.1 misreads Korean comments in files without a BOM.
param([Parameter(Mandatory = $true)][uint32]$ProcessId, [int]$Rounds = 3)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Windows {
  delegate bool Visit(IntPtr window, IntPtr unused);
  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr unused);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  public static List<IntPtr> Of(uint wanted) {
    var found = new List<IntPtr>();
    EnumWindows((window, unused) => { uint process; GetWindowThreadProcessId(window, out process); if (process == wanted) found.Add(window); return true; }, IntPtr.Zero);
    return found;
  }
}
"@
$document = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Document)
$answered = 0
for ($round = 0; $round -lt $Rounds; $round++) {
  foreach ($window in [Windows]::Of($ProcessId)) {
    try {
      $null = [System.Windows.Automation.AutomationElement]::FromHandle($window).FindFirst([System.Windows.Automation.TreeScope]::Descendants, $document)
      $answered++
    } catch { } # the window closed meanwhile
  }
  Start-Sleep -Milliseconds 100
}
$answered
