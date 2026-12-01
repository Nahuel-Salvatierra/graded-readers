# Registers a daily Windows Task Scheduler job that runs convert:night at 02:00.
# The script itself stops at CONVERT_NIGHT_END (default 08:00).
#
#   npm run night:install
#   powershell -ExecutionPolicy Bypass -File scripts/install-night-task.ps1

$ErrorActionPreference = "Stop"
$TaskName = "GradedReadersNightConvert"
$RepoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$Npm = (Get-Command npm.cmd -ErrorAction Stop).Source

$Action = New-ScheduledTaskAction `
  -Execute $Npm `
  -Argument "run convert:night" `
  -WorkingDirectory $RepoRoot.Path

$Trigger = New-ScheduledTaskTrigger -Daily -At 2:00AM

$Settings = New-ScheduledTaskSettingsSet `
  -StartWhenAvailable `
  -AllowStartIfOnBatteries `
  -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit (New-TimeSpan -Hours 7)

$Principal = New-ScheduledTaskPrincipal `
  -UserId $env:USERNAME `
  -LogonType Interactive `
  -RunLevel Limited

Register-ScheduledTask `
  -TaskName $TaskName `
  -Action $Action `
  -Trigger $Trigger `
  -Settings $Settings `
  -Principal $Principal `
  -Description "Graded readers overnight convert (02:00-08:00 local). Self-stops outside the window." `
  -Force | Out-Null

Write-Host "Installed task '$TaskName'."
Write-Host "  Runs daily at 02:00 from: $($RepoRoot.Path)"
Write-Host "  Command: npm run convert:night"
Write-Host "  Logs: data/logs/night-convert-YYYY-MM-DD.log"
Write-Host ""
Write-Host "Check:  schtasks /Query /TN $TaskName /V /FO LIST"
Write-Host "Remove: npm run night:uninstall"
