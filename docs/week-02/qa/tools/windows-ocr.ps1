# Reads text from PNG files with the OCR engine built into Windows and prints JSON (UTF-8).
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File windows-ocr.ps1 a.png b.png
# ASCII only on purpose: Windows PowerShell 5.1 misreads Korean comments in files without a BOM.
param([Parameter(Mandatory = $true, ValueFromRemainingArguments = $true)][string[]]$Path)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Wait-Result($Operation, [Type]$Type) {
  $task = $asTask.MakeGenericMethod($Type).Invoke($null, @($Operation))
  $task.Wait()
  $task.Result
}

$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('ko'))
if ($null -eq $engine) { throw 'Korean OCR is not installed in Windows.' }
$results = foreach ($item in $Path) {
  $file = Wait-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync((Resolve-Path -LiteralPath $item).ProviderPath)) ([Windows.Storage.StorageFile])
  $stream = Wait-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Wait-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Wait-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  $read = Wait-Result ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
  $clock.Stop()
  $words = @(foreach ($line in $read.Lines) {
    foreach ($word in $line.Words) {
      $box = $word.BoundingRect
      [ordered]@{ text = $word.Text; x = $box.X; y = $box.Y; width = $box.Width; height = $box.Height }
    }
  })
  [ordered]@{ ms = $clock.ElapsedMilliseconds; lines = @($read.Lines | ForEach-Object { $_.Text }); words = $words }
  $stream.Dispose()
}
ConvertTo-Json -InputObject @($results) -Depth 5 -Compress
