$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$startupLog = Join-Path ([System.IO.Path]::GetTempPath()) 'LaTeX-Studio-startup.log'
$errorLog = $startupLog + '.errors'

try {
    $dockerCommand = Get-Command docker.exe -ErrorAction SilentlyContinue
    $dockerPath = if ($dockerCommand) { $dockerCommand.Source } else {
        @(
            (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\resources\bin\docker.exe')
            (Join-Path $env:ProgramFiles 'Docker\Docker\resources\bin\docker.exe')
        ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    }
    if (-not $dockerPath) { throw 'Docker Desktop was not found. Install Docker Desktop first.' }

    function Test-DockerReady {
        try {
            & $dockerPath info --format '{{.ServerVersion}}' 2>$null | Out-Null
            return $LASTEXITCODE -eq 0
        } catch { return $false }
    }

    if (-not (Test-DockerReady)) {
        $dockerDirectory = Split-Path -Parent (Split-Path -Parent (Split-Path -Parent $dockerPath))
        $desktopPath = @(
            (Join-Path $dockerDirectory 'Docker Desktop.exe')
            (Join-Path $env:LOCALAPPDATA 'Programs\DockerDesktop\Docker Desktop.exe')
            (Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe')
        ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
        if (-not $desktopPath) { throw 'Docker Desktop executable was not found.' }

        $deadline = (Get-Date).AddMinutes(5)
        do {
            if (-not (Get-Process -Name 'Docker Desktop' -ErrorAction SilentlyContinue)) {
                Start-Process -FilePath $desktopPath -WindowStyle Hidden
            }
            Start-Sleep -Seconds 3
            if (Test-DockerReady) { break }
            if ((Get-Date) -ge $deadline) { throw 'Docker Desktop did not become ready within five minutes.' }
        } while ($true)
    }

    # Keep Windows fonts local and outside the Docker build context.
    $fontDirectory = Join-Path $PSScriptRoot '.fonts'
    New-Item -ItemType Directory -Path $fontDirectory -Force | Out-Null
    foreach ($face in 'times.ttf', 'timesbd.ttf', 'timesi.ttf', 'timesbi.ttf') {
        $source = Join-Path $env:WINDIR "Fonts\$face"
        $target = Join-Path $fontDirectory $face
        if ((Test-Path -LiteralPath $source) -and -not (Test-Path -LiteralPath $target)) {
            Copy-Item -LiteralPath $source -Destination $target -ErrorAction Continue
        }
    }

    $compose = Start-Process -FilePath $dockerPath -ArgumentList 'compose', 'up', '-d', '--wait' `
        -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -Wait -PassThru `
        -RedirectStandardOutput $startupLog -RedirectStandardError $errorLog
    if ($compose.ExitCode -ne 0) { throw 'Docker Compose could not start LaTeX Studio.' }

    Start-Process 'http://localhost:3000/'
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [void][System.Windows.Forms.MessageBox]::Show(
        "$($_.Exception.Message)`r`n`r`nStartup logs:`r`n$startupLog`r`n$errorLog",
        'LaTeX Studio', [System.Windows.Forms.MessageBoxButtons]::OK,
        [System.Windows.Forms.MessageBoxIcon]::Error
    )
    exit 1
}
