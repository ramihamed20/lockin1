param(
    [Parameter(Position = 0)]
    [ValidateSet('start','stop','restart','restart-backend','status','enter-ai','ai-check','ai-enable','worker','url','errors','access','credentials','manage')]
    [string]$Action = 'status',
    [Parameter(ValueFromRemainingArguments)]
    [string[]]$ManageArgs
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root 'backend'
$Frontend = Join-Path $Root 'frontend'
$State = Join-Path $env:LOCALAPPDATA 'LockinWrittenPreview'
$PgRoot = Join-Path $env:TEMP 'lockin-written-pg'
$PgCtl = Join-Path $PgRoot 'node_modules\@embedded-postgres\windows-x64\native\bin\pg_ctl.exe'
$PgData = Join-Path $PgRoot 'data'
$Python = Join-Path $env:TEMP 'lockin-finance-20261204\venv\Scripts\python.exe'
$Cloudflared = Join-Path $env:TEMP 'lockin-016-phone\cloudflared.exe'
$Database = 'lockin_written_preview'
$UrlFile = Join-Path $State 'tunnel.url'
$TokenFile = Join-Path $State 'workers-ai.token'
$AccountFile = Join-Path $State 'workers-ai.account'
$EnabledFile = Join-Path $State 'ai.enabled'

if (-not (Test-Path -LiteralPath $State)) {
    New-Item -ItemType Directory -Path $State | Out-Null
    $Identity = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
    & icacls.exe $State /grant:r "*${Identity}:(OI)(CI)F" /inheritance:r | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Unable to protect the local preview directory.' }
}
if (-not (Get-Acl -LiteralPath $State).AreAccessRulesProtected) {
    throw 'The local preview directory must have protected Windows permissions.'
}

function Get-PreviewUrl {
    if (Test-Path -LiteralPath $UrlFile) { (Get-Content -LiteralPath $UrlFile -Raw).Trim() }
}

function New-LocalCode([string]$Name, [int]$Size) {
    $File = Join-Path $State $Name
    if (Test-Path -LiteralPath $File) { return }
    $Bytes = New-Object byte[] $Size
    $Rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $Rng.GetBytes($Bytes) } finally { $Rng.Dispose() }
    [IO.File]::WriteAllText($File, ([BitConverter]::ToString($Bytes) -replace '-', '').ToLowerInvariant())
}

function Get-OwnedProcess([string]$Name) {
    $File = Join-Path $State "$Name.process.json"
    if (-not (Test-Path -LiteralPath $File)) { return }
    $Record = Get-Content -LiteralPath $File -Raw | ConvertFrom-Json
    $Process = Get-Process -Id $Record.id -ErrorAction SilentlyContinue
    if ($Process -and $Process.StartTime.ToFileTimeUtc().ToString() -eq $Record.started) { $Process }
}

function Stop-OwnedProcess([string]$Name) {
    $Process = Get-OwnedProcess $Name
    if ($Process) { Stop-Process -InputObject $Process; $Process.WaitForExit(5000) | Out-Null }
}

function Start-OwnedProcess([string]$Name, [string]$Exe, [string]$Arguments, [string]$WorkingDirectory) {
    if (Get-OwnedProcess $Name) { return }
    $Process = Start-Process -FilePath $Exe -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory `
        -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $State "$Name.out.log") `
        -RedirectStandardError (Join-Path $State "$Name.err.log")
    @{ id = $Process.Id; started = $Process.StartTime.ToFileTimeUtc().ToString() } |
        ConvertTo-Json | Set-Content -LiteralPath (Join-Path $State "$Name.process.json") -Encoding Ascii
}

function Start-Database {
    & $PgCtl -D $PgData status | Out-Null
    if ($LASTEXITCODE -ne 0) {
        & $PgCtl -D $PgData -l (Join-Path $PgRoot 'postgres.log') -o '-h 127.0.0.1 -p 55432' -w start
        if ($LASTEXITCODE -ne 0) { throw 'The existing written exam PostgreSQL cluster could not start.' }
    }
    @'
import sys
import psycopg
from psycopg import sql

name = sys.argv[1]
with psycopg.connect(host="127.0.0.1", port=55432, user="lockin", dbname="postgres", autocommit=True) as conn:
    if not conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,)).fetchone():
        conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
'@ | & $Python - $Database
    if ($LASTEXITCODE -ne 0) { throw 'Unable to prepare the dedicated local preview database.' }
}

function Wait-Listener([string]$Name, [int]$Port) {
    for ($Attempt = 0; $Attempt -lt 80; $Attempt++) {
        if (-not (Get-OwnedProcess $Name)) { throw "$Name exited. Run written-preview.ps1 errors." }
        $Probe = [Net.Sockets.TcpClient]::new()
        try {
            $Probe.Connect('127.0.0.1', $Port)
            return
        } catch {
            Start-Sleep -Milliseconds 250
        } finally {
            $Probe.Dispose()
        }
    }
    throw "$Name did not listen on port $Port."
}

function Set-DjangoEnvironment {
    # Ignore inherited deployment database URLs, database credentials and AI tokens.
    foreach ($Key in @('DATABASE_URL','DATABASE_URL_FILE','POSTGRES_PASSWORD','POSTGRES_PASSWORD_FILE',
        'POSTGRES_SSLROOTCERT','WRITTEN_AI_API_TOKEN','WRITTEN_AI_API_TOKEN_FILE')) {
        Remove-Item -Path "env:$Key" -ErrorAction SilentlyContinue
    }
    $env:POSTGRES_HOST = '127.0.0.1'
    $env:POSTGRES_PORT = '55432'
    $env:POSTGRES_SSLMODE = 'disable'
    $env:POSTGRES_DB = $Database
    $env:POSTGRES_USER = 'lockin'
    $env:WRITTEN_EXAMS_ENABLED = 'true'
    $env:WRITTEN_AI_ENABLED = if (Test-Path -LiteralPath $EnabledFile) { 'true' } else { 'false' }
    $env:WRITTEN_AI_MODEL = '@cf/google/gemma-4-26b-a4b-it'
    $env:WRITTEN_AI_USER_DAILY_LIMIT = '10'
    $env:WRITTEN_AI_SITE_DAILY_LIMIT = '300'
    $env:WRITTEN_EXAM_INTERVAL_SECONDS = '15'
    $env:WRITTEN_AI_ACCOUNT_ID = ''
    if ((Test-Path -LiteralPath $AccountFile) -and (Test-Path -LiteralPath $TokenFile)) {
        $env:WRITTEN_AI_ACCOUNT_ID = (Get-Content -LiteralPath $AccountFile -Raw).Trim()
        $env:WRITTEN_AI_API_TOKEN_FILE = $TokenFile
    }
    $env:DJANGO_SETTINGS_MODULE = 'config.settings.local'
    $env:LOCKIN_LOCAL_HTTPS_PREVIEW = 'true'
    $env:DJANGO_SECRET_KEY = (Get-Content -LiteralPath (Join-Path $State 'django.key') -Raw).Trim()
    $env:DJANGO_ALLOWED_HOSTS = '127.0.0.1,localhost'
    $env:DJANGO_CSRF_TRUSTED_ORIGINS = ''
    $env:PUBLIC_APP_URL = 'http://127.0.0.1:55173'
    $Public = Get-PreviewUrl
    if ($Public) {
        $env:DJANGO_ALLOWED_HOSTS += ',' + ([uri]$Public).Host
        $env:DJANGO_CSRF_TRUSTED_ORIGINS = $Public
        $env:PUBLIC_APP_URL = $Public
    }
    $env:DJANGO_LOG_LEVEL = 'WARNING'
    $env:PYTHONIOENCODING = 'utf-8'
    $env:PYTHONUNBUFFERED = '1'
}

function Invoke-Manage([string[]]$Arguments) {
    Push-Location $Backend
    try {
        & $Python manage.py @Arguments --settings=config.settings.local
        if ($LASTEXITCODE -ne 0) { throw "Django command '$($Arguments[0])' failed." }
    } finally { Pop-Location }
}

function Start-Backend {
    Set-DjangoEnvironment
    Invoke-Manage @('migrate', '--noinput')
    Start-OwnedProcess 'backend' $Python 'manage.py runserver 127.0.0.1:55180 --noreload --settings=config.settings.local' $Backend
    Wait-Listener 'backend' 55180
    Start-OwnedProcess 'worker' $Python 'manage.py run_operations_scheduler --only written_exams --settings=config.settings.local' $Backend
    Start-Sleep -Milliseconds 800
    if (-not (Get-OwnedProcess 'worker')) { throw 'The written-exams worker exited.' }
}

function Restart-Backend {
    Stop-OwnedProcess 'worker'
    Stop-OwnedProcess 'backend'
    Start-Database
    Start-Backend
}

function Start-Preview {
    Start-Database
    $Node = (Get-Command node.exe).Source
    New-LocalCode 'preview.code' 9
    if (-not (Get-OwnedProcess 'tunnel')) {
        Clear-Content -LiteralPath $UrlFile -ErrorAction SilentlyContinue
    }
    Start-OwnedProcess 'gateway' $Node ('"{0}" "{1}"' -f (Join-Path $PSScriptRoot 'written-preview-gateway.mjs'), $State) $Root
    Wait-Listener 'gateway' 55181
    Start-OwnedProcess 'tunnel' $Cloudflared 'tunnel --no-autoupdate --url http://127.0.0.1:55181' $Root
    for ($Attempt = 0; $Attempt -lt 80 -and -not (Get-PreviewUrl); $Attempt++) {
        if (-not (Get-OwnedProcess 'tunnel')) { throw 'Cloudflared exited. Run written-preview.ps1 errors.' }
        $Match = Select-String -LiteralPath (Join-Path $State 'tunnel.err.log') -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' |
            Select-Object -First 1
        if ($Match) { Set-Content -LiteralPath $UrlFile -Value $Match.Matches[0].Value -Encoding Ascii }
        else { Start-Sleep -Milliseconds 500 }
    }
    $Public = Get-PreviewUrl
    if (-not $Public) { throw 'Cloudflared has not assigned a preview hostname.' }
    foreach ($Key in @('WRITTEN_AI_API_TOKEN','WRITTEN_AI_API_TOKEN_FILE','WRITTEN_AI_ACCOUNT_ID','DJANGO_SECRET_KEY')) {
        Remove-Item -Path "env:$Key" -ErrorAction SilentlyContinue
    }
    $env:LOCKIN_STAGING_HMR = '1'
    $env:VITE_DJANGO_PROXY_TARGET = 'http://127.0.0.1:55180'
    $env:__VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS = ([uri]$Public).Host
    Start-OwnedProcess 'vite' $Node 'node_modules/vite/bin/vite.js --host 127.0.0.1 --port 55173 --strictPort' $Frontend
    Wait-Listener 'vite' 55173
    Start-Backend
    Write-Output $Public
}

function Show-Worker {
    $Process = Get-OwnedProcess 'worker'
    if (-not $Process) { throw 'Written-exams scheduler is stopped.' }
    Write-Output "Written-exams scheduler PID $($Process.Id)"
    Set-DjangoEnvironment
    $Query = @'
from django.db.models import Count
from apps.operations_integrations.models import ScheduledJobState
from apps.questions.models import WrittenExamSession

job = ScheduledJobState.objects.filter(code="written_exams").first()
if job is None:
    print("Waiting for the first scheduler run.")
else:
    print(f"Scheduler: {job.status}; runs={job.run_count}; failures={job.failure_count}")
    print(f"Last success: {job.last_succeeded_at}; next due: {job.next_run_at}")
print(list(WrittenExamSession.objects.values("status", "failure").annotate(total=Count("pk")).order_by("status")))
'@
    Invoke-Manage @('shell', '-c', $Query)
}

New-LocalCode 'django.key' 32
switch ($Action) {
    'start' { Start-Preview }
    'stop' {
        foreach ($Name in @('tunnel','gateway','vite','worker','backend')) { Stop-OwnedProcess $Name }
        & $PgCtl -D $PgData status | Out-Null
        if ($LASTEXITCODE -eq 0) { & $PgCtl -D $PgData -m fast -w stop }
    }
    'restart' {
        foreach ($Name in @('gateway','vite','worker','backend')) { Stop-OwnedProcess $Name }
        Start-Preview
    }
    'restart-backend' { Restart-Backend }
    'status' {
        foreach ($Name in @('gateway','tunnel','vite','backend','worker')) {
            $Process = Get-OwnedProcess $Name
            if ($Process) { "$Name running (PID $($Process.Id))" } else { "$Name stopped" }
        }
        & $PgCtl -D $PgData status
        if (Get-OwnedProcess 'tunnel') { Get-PreviewUrl }
    }
    'enter-ai' {
        $Form = Join-Path $State 'Enter-WorkersAI.ps1'
        if (-not (Test-Path -LiteralPath $Form)) { throw 'The local credential form is missing.' }
        Start-Process -FilePath powershell.exe -ArgumentList ('-NoProfile -STA -ExecutionPolicy RemoteSigned -File "{0}"' -f $Form) -WindowStyle Hidden
    }
    'ai-check' { Set-DjangoEnvironment; Invoke-Manage @('check_written_ai','--live') }
    'ai-enable' {
        Set-DjangoEnvironment
        Invoke-Manage @('check_written_ai','--live')
        Set-Content -LiteralPath $EnabledFile -Value 'true' -Encoding Ascii
        Restart-Backend
    }
    'worker' { Show-Worker }
    'url' {
        if (-not (Get-OwnedProcess 'tunnel')) { throw 'Cloudflared is stopped.' }
        Get-PreviewUrl
    }
    'errors' {
        foreach ($Name in @('tunnel','gateway','vite','backend','worker')) {
            $File = Join-Path $State "$Name.err.log"
            if (-not (Test-Path -LiteralPath $File)) { continue }
            $Lines = @(Get-Content -LiteralPath $File -Tail 200 | Where-Object { $_ -match 'ERR|Error|failed|exception' })
            $Kinds = @($Lines | ForEach-Object {
                if ($_ -match '\b([A-Za-z]+(?:Error|Exception))\b') { $Matches[1] }
                elseif ($_ -match '\b(ERR|ERROR)\b') { 'Error' }
                else { 'Failure' }
            } | Group-Object | ForEach-Object { "$($_.Name)=$($_.Count)" })
            "$Name recent errors: $($Kinds -join ', ')"
        }
    }
    'access' { Get-Content -LiteralPath (Join-Path $State 'preview.code') }
    'credentials' { Get-Content -LiteralPath (Join-Path $State 'demo-credentials.json') }
    'manage' { Set-DjangoEnvironment; Invoke-Manage $ManageArgs }
}
