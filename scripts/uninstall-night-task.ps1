# Removes the GradedReadersNightConvert scheduled task.
#
#   npm run night:uninstall

$ErrorActionPreference = "Stop"
$TaskName = "GradedReadersNightConvert"

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if (-not $existing) {
  Write-Host "Task '$TaskName' not found - nothing to remove."
  exit 0
}

Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
Write-Host "Removed task '$TaskName'."
