param(
    [ValidateSet('sync','watch','status','manage','start-watch','stop-watch','reload')]
    [string]$Action = 'sync',
    [Parameter(ValueFromRemainingArguments)] [string[]]$ManageArguments
)
$ErrorActionPreference = 'Stop'
$State = Join-Path $env:LOCALAPPDATA 'Lockin016Tunnel'
$Repo = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$Active = Join-Path $State 'active-release.json'
$LastGood = Join-Path $State 'last-good-release.json'
$Legacy = Join-Path $State 'preview.ps1'
$Node = (Get-Command node.exe).Source
$BasePython = Join-Path $env:TEMP 'lockin-finance-20261204/venv/Scripts/python.exe'
$TunnelOriginPattern = '^https://[a-z0-9-]+\.trycloudflare\.com$'
$WorkerJobs = @('written_exams','intelligence_outbox_fast','study_reminders','biweekly_reports','subscription_lifecycle','lock_in_expiry')
$SettingsModule = 'preview_settings'
$ReleaseRef = 'refs/remotes/origin/0.1.6'

function Read-State {
    if (Test-Path -LiteralPath $Active) { Get-Content -LiteralPath $Active -Raw | ConvertFrom-Json }
}

function Write-State($Release, [string]$Path = $Active) {
    if ($Release.commit -notmatch '^[a-f0-9]{40}$' -or !$Release.database) { throw 'Invalid preview release manifest.' }
    $Temporary = "$Path.$PID.tmp"
    $Release | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Temporary -Encoding utf8NoBOM
    [IO.File]::Move($Temporary, $Path, $true)
}

function Get-Origin {
    $Origin = (Get-Content -LiteralPath (Join-Path $State 'tunnel.url') -Raw).Trim()
    if ($Origin -notmatch $TunnelOriginPattern) { throw 'The preview tunnel did not return a valid hostname.' }
    $Origin
}

function Get-Owned([string]$Name) {
    $File = Join-Path $State "$Name.process.json"
    if (!(Test-Path -LiteralPath $File)) { return }
    $Record = Get-Content -LiteralPath $File -Raw | ConvertFrom-Json
    $Process = Get-Process -Id $Record.id -ErrorAction SilentlyContinue
    if ($Process -and $Process.StartTime.ToFileTimeUtc().ToString() -eq $Record.started) { $Process }
}

function Stop-Owned([string]$Name) {
    $Process = Get-Owned $Name
    if (!$Process) { return }
    taskkill /PID $Process.Id /T /F | Out-Null
    if (!$Process.WaitForExit(5000)) { throw "Cannot stop preview process $Name." }
}

function Start-Owned([string]$Name, [string]$Binary, [string]$Arguments, [string]$Folder) {
    if (Get-Owned $Name) { return }
    $Process = Start-Process -FilePath $Binary -ArgumentList $Arguments -WorkingDirectory $Folder -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $State "$Name.out.log") -RedirectStandardError (Join-Path $State "$Name.err.log")
    @{ id = $Process.Id; started = $Process.StartTime.ToFileTimeUtc().ToString() } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $State "$Name.process.json") -Encoding ascii
}

function Ensure-Tunnel {
    if (!(Get-Owned 'tunnel')) {
        Set-Content -LiteralPath (Join-Path $State 'tunnel.url') -Value '' -Encoding ascii
        Start-Owned 'tunnel' (Join-Path $env:TEMP 'lockin-016-phone/cloudflared.exe') 'tunnel --no-autoupdate --protocol http2 --url http://127.0.0.1:55281' $Repo
        for ($attempt = 0; $attempt -lt 45; $attempt++) {
            $Match = Select-String -Path (Join-Path $State 'tunnel.err.log') -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
            if ($Match) {
                Set-Content -LiteralPath (Join-Path $State 'tunnel.url') -Value $Match.Matches[0].Value -Encoding ascii
                break
            }
            Start-Sleep -Seconds 1
        }
    }
    Get-Origin
}

function Ensure-Database {
    $Pg = Join-Path $env:TEMP 'lockin-written-pg'
    $Ctl = Join-Path $Pg 'node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe'
    $Data = Join-Path $Pg 'data'
    & $Ctl -D $Data status | Out-Null
    if ($LASTEXITCODE) {
        & $Ctl -D $Data -l (Join-Path $Pg 'postgres.log') -o '-h 127.0.0.1 -p 55432' -w start
        if ($LASTEXITCODE) { throw 'The isolated PostgreSQL server failed to start.' }
    }
}

function Set-BackendEnv($Release) {
    # Force local flags and storage before base.py loads.
    foreach ($Name in @('DATABASE_URL','DATABASE_URL_FILE','POSTGRES_PASSWORD','POSTGRES_PASSWORD_FILE','DJANGO_SECRET_KEY_FILE','GOOGLE_OAUTH_CLIENT_SECRET_FILE','TELEGRAM_BOT_TOKEN_FILE','TELEGRAM_WEBHOOK_SECRET_TOKEN_FILE','KNOWLEDGE_AI_API_TOKEN_FILE','WRITTEN_AI_API_TOKEN_FILE')) {
        Remove-Item -LiteralPath "env:$Name" -ErrorAction SilentlyContinue
    }
    $env:LOCKIN_PREVIEW_STATE = $State
    $env:LOCKIN_PREVIEW_ORIGIN = Get-Origin
    $env:LOCKIN_PREVIEW_DB = $Release.database
    $env:LOCKIN_PREVIEW_STATIC = $Release.staticDir
    $env:POSTGRES_HOST = '127.0.0.1'
    $env:POSTGRES_PORT = '55432'
    $env:POSTGRES_DB = $Release.database
    $env:POSTGRES_USER = 'lockin'
    $env:POSTGRES_SSLMODE = 'disable'
    $env:PAYMENT_PROVIDER = 'none'
    $env:STORAGE_BACKEND = 'filesystem'
    $env:DJANGO_SECRET_KEY = (Get-Content -LiteralPath (Join-Path $State 'django.key') -Raw).Trim()
    $env:LOCKIN_LOCAL_HTTPS_PREVIEW = 'true'
    $env:PYTHONPATH = $PSScriptRoot
    $env:DJANGO_SETTINGS_MODULE = $SettingsModule
    $env:PYTHONIOENCODING = 'utf-8'
    $env:PYTHONUNBUFFERED = '1'
    $env:DJANGO_LOG_LEVEL = 'WARNING'
}

function Invoke-Manage($Release, [string[]]$Arguments) {
    Set-BackendEnv $Release
    Push-Location (Join-Path $Release.source 'backend')
    try {
        & $Release.python manage.py @Arguments
        if ($LASTEXITCODE) { throw "Django command '$($Arguments[0])' failed." }
    } finally { Pop-Location }
}

function Stop-Backend {
    foreach ($Job in $WorkerJobs) { Stop-Owned "preview-$Job" }
    Stop-Owned 'worker'
    Stop-Owned 'backend'
}

function Start-Backend($Release) {
    Set-BackendEnv $Release
    Start-Owned 'backend' $Release.python "manage.py runserver 127.0.0.1:$($Release.backendPort) --noreload" (Join-Path $Release.source 'backend')
}

function Start-Workers($Release) {
    Set-BackendEnv $Release
    foreach ($Job in $WorkerJobs) {
        Start-Owned "preview-$Job" $Release.python "manage.py run_operations_scheduler --only $Job" (Join-Path $Release.source 'backend')
    }
}

function Start-Gateway {
    Start-Owned 'gateway' $Node ('"{0}" "{1}"' -f (Join-Path $PSScriptRoot 'gateway.mjs'), $State) $Repo
}

function Test-Public([string]$Commit) {
    $Origin = Get-Origin
    for ($Attempt = 0; $Attempt -lt 18; $Attempt++) {
        try {
            $Ready = Invoke-WebRequest "$Origin/api/v1/health/ready" -TimeoutSec 5
            if ($Ready.StatusCode -eq 200 -and $Ready.Headers['X-Lockin-Commit'] -contains $Commit) { break }
        } catch { Start-Sleep -Seconds 1 }
        if ($Attempt -eq 17) { throw "Tunnel health check failed for $Commit." }
    }
    $Build = Invoke-RestMethod "$Origin/__preview/build" -TimeoutSec 10
    if ($Build.commit -ne $Commit -or $Build.branch -ne '0.1.6') { throw 'The gateway is serving a different build.' }
    foreach ($Route in @('/home/','/founder/','/en/founder/','/llms-full.txt','/service-worker.js')) {
        $Response = Invoke-WebRequest "$Origin$Route" -TimeoutSec 10
        $Body = $Response.Content
        if ($Body -is [byte[]]) { $Body = [Text.Encoding]::UTF8.GetString($Body) }
        if ($Response.StatusCode -ne 200 -or !$Body -or $Body -match '<div id="root"') { throw "Wrong response for $Route." }
        if ($Route -eq '/llms-full.txt' -and ($Response.Headers['Content-Type'] -notmatch 'text/plain')) {
            throw 'The AI knowledge export was not served as text.'
        }
    }
}

function Build-Release([string]$Commit, $Current) {
    $Short = $Commit.Substring(0, 8)
    $Source = Join-Path $State "source-$Short"
    if (!(Test-Path -LiteralPath $Source)) {
        git -C $Repo worktree add --detach $Source $Commit | Out-Host
        if ($LASTEXITCODE) { throw 'Could not create detached preview worktree.' }
    }
    if ((git -C $Source rev-parse HEAD) -ne $Commit -or @(git -C $Source status --porcelain).Count) {
        throw "Preview source is no longer a clean checkout of $Commit."
    }
    $ReleaseDir = Join-Path $State "release-$Short"
    $Dist = Join-Path $ReleaseDir 'dist'
    $Static = Join-Path $ReleaseDir 'static'
    $Project = Join-Path $Source 'backend/pyproject.toml'
    $DependencyHash = (Get-FileHash $Project).Hash
    & $BasePython (Join-Path $PSScriptRoot 'check_dependencies.py') $Project
    $BaseCompatible = $LASTEXITCODE -eq 0
    if ($Current -and $Current.dependencyHash -eq $DependencyHash -and (Test-Path -LiteralPath $Current.python)) {
        $Python = $Current.python
    } elseif ($BaseCompatible) {
        $Python = $BasePython
    } else {
        $DependencyDir = Join-Path $State "python-$($DependencyHash.Substring(0, 12))"
        $Python = Join-Path $DependencyDir 'Scripts/python.exe'
        if (!(Test-Path -LiteralPath $Python)) {
            & $BasePython -m venv $DependencyDir | Out-Host
            if ($LASTEXITCODE) { throw 'Could not provision Python dependencies.' }
        }
        $PinnedRequirements = Join-Path $DependencyDir 'requirements.txt'
        & $BasePython (Join-Path $PSScriptRoot 'check_dependencies.py') $Project $PinnedRequirements
        if ($LASTEXITCODE) { throw 'Could not extract branch Python dependencies.' }
        & $Python -m pip install --disable-pip-version-check -r $PinnedRequirements | Out-Host
        if ($LASTEXITCODE) { throw 'Could not install branch backend dependencies.' }
        & $Python -m pip check | Out-Host
        if ($LASTEXITCODE) { throw 'Backend dependencies are inconsistent.' }
    }
    $Frontend = Join-Path $Source 'frontend'
    Push-Location $Frontend
    try {
        pnpm install --frozen-lockfile | Out-Host
        if ($LASTEXITCODE) { throw 'Could not install the branch frontend lockfile.' }
        Get-ChildItem Env: | Where-Object Name -Match '^(VITE_|LOCKIN_MOTION_)' |
            ForEach-Object { Remove-Item -LiteralPath "env:$($_.Name)" }
        $env:VITE_APP_VERSION = "staging-$Commit"
        $env:VITE_WALLET_PILOT = 'true'
        $env:LOCKIN_MOTION_PREVIEW = '1'
        $env:LOCKIN_MOTION_SHOWCASE = '0'
        $env:VITE_BASE_PATH = '/'
        & $Node node_modules/vite/bin/vite.js build --outDir $Dist --emptyOutDir | Out-Host
        if ($LASTEXITCODE) { throw 'Could not build the preview frontend.' }
    } finally { Pop-Location }
    @{
        source = $Source; dist = $Dist; staticDir = $Static; python = $Python
        database = "lockin_preview_$($Short)_$((Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss'))"
        commit = $Commit; updatedAt = (Get-Date).ToUniversalTime().ToString('o'); dependencyHash = $DependencyHash
        backendPort = 55280; previousDist = if ($Current) { $Current.dist } else { Join-Path $State 'dist' }
        origin = Get-Origin; readOnly = $true
    }
}

function Sync-Preview([switch]$Reload) {
    $Mutex = [Threading.Mutex]::new($false, 'Lockin016LocalPreviewSync')
    try {
        if (!$Mutex.WaitOne(0)) { $Mutex.Dispose(); return }
    } catch [Threading.AbandonedMutexException] {}
    try {
        $Current = Read-State
        $Origin = Ensure-Tunnel
        Ensure-Database
        if ($Current.readOnly) {
            Stop-Backend
            if (Test-Path -LiteralPath $LastGood) {
                $Current = Get-Content -LiteralPath $LastGood -Raw | ConvertFrom-Json
                Write-State $Current
            } else {
                Move-Item -LiteralPath $Active -Destination "$Active.interrupted-$PID"
                $Current = $null
                & $Legacy restart
            }
        }
        $OldOrigin = if ($Current) { $Current.origin }
        # Restore the last release before fetching so a GitHub outage does not strand a restarted PC.
        if ($Current) {
            if ($Reload -or $OldOrigin -ne $Origin) {
                Stop-Backend
                $Current.origin = $Origin
                Write-State $Current
            }
            if ($Reload) { Stop-Owned 'gateway' }
            Start-Gateway
            Start-Backend $Current
            Start-Workers $Current
        }
        git -C $Repo fetch --no-tags https://github.com/ramihamed20/lockin1.git "refs/heads/0.1.6:$ReleaseRef"
        if ($LASTEXITCODE) { throw 'GitHub fetch failed. The active release was retained.' }
        $Commit = git -C $Repo rev-parse $ReleaseRef
        if ($LASTEXITCODE -or $Commit -notmatch '^[a-f0-9]{40}$') { throw 'Invalid 0.1.6 ref.' }
        if ($Current -and $Current.commit -eq $Commit) {
            Test-Public $Commit
            return
        }
        $Candidate = Build-Release $Commit $Current
        $SourceDb = if ($Current) { $Current.database } else { 'lockin_branch_016_tunnel' }
        try {
            if ($Current) {
                Write-State $Current $LastGood
                $Current.readOnly = $true
                Write-State $Current
            }
            Stop-Backend
            & $Candidate.python (Join-Path $PSScriptRoot 'clone_database.py') $SourceDb $Candidate.database
            if ($LASTEXITCODE) { throw 'Isolated database clone failed.' }
            Invoke-Manage $Candidate @('migrate','--noinput')
            Invoke-Manage $Candidate @('migrate','--check')
            Invoke-Manage $Candidate @('check')
            Invoke-Manage $Candidate @('collectstatic','--noinput')
            Start-Backend $Candidate
            Write-State $Candidate
            if (!$Current) {
                Stop-Owned 'gateway'
                Start-Gateway
            }
            Test-Public $Commit
            Start-Workers $Candidate
            Start-Sleep -Seconds 2
            foreach ($Job in $WorkerJobs) {
                if (!(Get-Owned "preview-$Job")) { throw "Preview worker $Job failed to start." }
            }
            $Candidate.readOnly = $false
            $Candidate.updatedAt = (Get-Date).ToUniversalTime().ToString('o')
            Write-State $Candidate
            Write-State $Candidate $LastGood
            Stop-Owned 'vite'
            "$Origin — 0.1.6 $Commit"
        } catch {
            Stop-Backend
            if ($Current) {
                $Current.readOnly = $false
                Write-State $Current
                Start-Backend $Current
                Start-Workers $Current
            } else {
                if (Test-Path -LiteralPath $Active) { Move-Item -LiteralPath $Active -Destination "$Active.failed-$PID" }
                & $Legacy restart
            }
            throw
        }
    } finally {
        $Mutex.ReleaseMutex()
        $Mutex.Dispose()
    }
}

switch ($Action) {
    'sync' { Sync-Preview }
    'reload' { Sync-Preview -Reload }
    'status' {
        Get-Origin
        $Release = Read-State
        if ($Release) { $Release | Select-Object commit, updatedAt, database, readOnly }
        foreach ($Name in @('tunnel','gateway','backend') + @($WorkerJobs | ForEach-Object { "preview-$_" })) {
            "$Name running: $([bool](Get-Owned $Name))"
        }
    }
    'manage' {
        $Release = Read-State
        if (!$Release) { throw 'No synchronized release. Run sync first.' }
        Invoke-Manage $Release $ManageArguments
    }
    'watch' {
        while ($true) {
            try { Sync-Preview } catch { Write-Warning "$(Get-Date -Format o) $($_.Exception.Message)" }
            Start-Sleep -Seconds 120
        }
    }
    'start-watch' {
        $PowerShell = (Get-Process -Id $PID).Path
        Start-Owned 'preview-sync' $PowerShell ('-NoProfile -File "{0}" watch' -f $PSCommandPath) $Repo
    }
    'stop-watch' { Stop-Owned 'preview-sync' }
}
