<#
.SYNOPSIS
  Registers, switches on or switches off the weekly dream (Windows Task Scheduler).

.DESCRIPTION
  Default: registers the task "Treningsagent weekly dream", every Sunday and Wednesday at 20:00,
  or replaces it when it exists already. The OFF file stays as it is.
  (run-dream.mjs skips a run when nothing is new since the last dream). The task
  runs `node scripts/agent-team/run-dream.mjs` in the main repo folder. That script makes its
  own worktree on a dream/<date> branch and commits there. When every
  gate passed, it pushes that branch and opens a PR (docs/agent-team.md). It never merges.

  -Off  Stops the dream without removing the task: creates the OFF file in the inbox folder
        (run-dream.mjs checks it). Also use it to pause for a week.
  -On   Removes the OFF file.
  -Unregister  Removes the task.

  All switches honour -WhatIf and -Confirm. Run with -WhatIf first.

.EXAMPLE
  powershell -File scripts/register-dream-task.ps1 -WhatIf
  powershell -File scripts/register-dream-task.ps1
  powershell -File scripts/register-dream-task.ps1 -Off
#>
[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'Medium')]
param(
  [switch]$Off,
  [switch]$On,
  [switch]$Unregister,
  [string]$RepoFolder,
  [string]$Time = '20:00',
  [string]$TaskName = 'Treningsagent weekly dream'
)

$ErrorActionPreference = 'Stop'

if (-not $RepoFolder) {
  # The main folder of the repo: the parent of the shared .git folder, from any worktree.
  $common = (& git -C $PSScriptRoot rev-parse --path-format=absolute --git-common-dir).Trim()
  $RepoFolder = Split-Path -Parent $common
}
$inbox = Join-Path $HOME '.claude\agent-inbox\treningsagent'
$offFile = Join-Path $inbox 'OFF'

if ($Off) {
  if ($PSCmdlet.ShouldProcess($offFile, 'Create the OFF file (the dream stops until it is removed)')) {
    New-Item -ItemType Directory -Force -Path $inbox | Out-Null
    Set-Content -Path $offFile -Value 'The weekly dream is off. Remove this file or run register-dream-task.ps1 -On.' -Encoding utf8
    Write-Host "Dream is OFF. The task stays registered but run-dream.mjs exits at once."
  }
  return
}

if ($On) {
  if ($PSCmdlet.ShouldProcess($offFile, 'Remove the OFF file')) {
    Remove-Item -Path $offFile -ErrorAction SilentlyContinue
    Write-Host 'Dream is ON.'
  }
  return
}

if ($Unregister) {
  if ($PSCmdlet.ShouldProcess($TaskName, 'Unregister the scheduled task')) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Host "Removed task '$TaskName'."
  }
  return
}

$node = (Get-Command node -ErrorAction Stop).Source
# The scripts use import.meta.main (Node 24.2+, or 22.18+). On an older Node they would exit 0 and do nothing.
$nodeVersion = [version](& $node --version).TrimStart('v')
if ($nodeVersion -lt [version]'22.18.0') { throw "Node $nodeVersion is too old for the dream scripts (needs 22.18 or newer)." }
$script = Join-Path $RepoFolder 'scripts\agent-team\run-dream.mjs'
if (-not (Test-Path $script) -and -not $WhatIfPreference) {
  throw "Not found: $script. Merge the agent-team branch into the main folder first."
}

$action = New-ScheduledTaskAction -Execute $node -Argument "`"$script`"" -WorkingDirectory $RepoFolder
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday, Wednesday -At $Time
# Run only when the user is logged in (the transcripts are on this PC), and catch up after a missed start.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Hours 3) -DontStopOnIdleEnd -AllowStartIfOnBatteries

$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$verb = if ($existing) { 'Replace the registered task' } else { 'Register' }
if ($PSCmdlet.ShouldProcess($TaskName, "${verb}: every Sunday and Wednesday at $Time run $node `"$script`" in $RepoFolder")) {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force `
    -Description 'Builds the Treningsagent agents memory from the inbox and transcripts. Commits on dream/<date> and opens a PR when every gate passed. Never merges.' | Out-Null
  $done = if ($existing) { 'Replaced' } else { 'Registered' }
  Write-Host "$done '$TaskName': Sundays and Wednesdays at $Time. Switch it off with -Off, remove it with -Unregister."
}
