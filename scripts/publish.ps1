param(
    [ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$')]
    [string]$Repository = 'cropmix-simulator'
)
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

function Run-Command {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Program $($Arguments -join ' ') failed (exit $LASTEXITCODE)."
    }
}
function Try-Command {
    param([string]$Program, [string[]]$Arguments)
    $ErrorActionPreference = 'Continue'
    $lines = @(& $Program @Arguments 2>&1)
    $code = $LASTEXITCODE
    return [PSCustomObject]@{ Code = $code; Text = (($lines | ForEach-Object { "$_" }) -join "`n") }
}
function Read-Command {
    param([string]$Program, [string[]]$Arguments)
    $r = Try-Command $Program $Arguments
    if ($r.Code -ne 0) {
        throw "$Program $($Arguments -join ' ') failed.`n$($r.Text)"
    }
    return $r.Text
}
function Refresh-Path {
    $paths = @(
        $env:Path,
        [Environment]::GetEnvironmentVariable('Path', 'Machine'),
        [Environment]::GetEnvironmentVariable('Path', 'User'),
        "$env:ProgramFiles\Git\cmd",
        "$env:ProgramFiles\GitHub CLI",
        "$env:LOCALAPPDATA\Programs\Git\cmd",
        "$env:LOCALAPPDATA\Microsoft\WinGet\Links"
    )
    $env:Path = ($paths | Where-Object { $_ }) -join ';'
}
function Ensure-Tool {
    param([string]$Name, [string]$Package, [string]$Download)
    if (Get-Command $Name -ErrorAction SilentlyContinue) { return }
    Refresh-Path
    if (Get-Command $Name -ErrorAction SilentlyContinue) { return }
    Write-Host "$Name is required. Official installer: $Download"
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "Install $Name from the link above, then double-click the publisher again."
    }
    $answer = Read-Host "Install $Name via Windows Package Manager now? [Y/n]"
    if ($answer -and $answer -notmatch '^(y|yes|o|oui)$') {
        throw "Install $Name and rerun the publisher."
    }
    Run-Command 'winget' @('install','--id',$Package,'--exact','--source','winget')
    Refresh-Path
    if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
        throw "$Name is installed. Close this window and launch the publisher again to refresh PATH."
    }
}
function Get-Api {
    param([string]$Endpoint)
    return (Try-Command 'gh' @('api','--include',$Endpoint))
}
function Is-NotFound {
    param($Response)
    return ($Response.Text -match '(?im)^HTTP/\S+\s+404\b' -or $Response.Text -match '\(HTTP 404\)')
}
function Assert-PublicFiles {
    $required = @('dist/index.html','dist/model_config.json','dist/python/cropmix-0.2.0-py3-none-any.whl','dist/geometry.json','dist/initial.json','dist/worker.js','dist/ssa.wasm','.github/workflows/deploy.yml','LICENSE','scripts/verify_release.py')
    foreach ($f in $required) {
        if (-not (Test-Path -LiteralPath $f -PathType Leaf)) { throw "Missing $f. Extract the complete ZIP before publishing." }
    }
    $cfg = Get-Content -LiteralPath 'dist/model_config.json' -Raw | ConvertFrom-Json
    if ($cfg.PSObject.Properties.Name -contains 'archive') { throw 'Archived research data found. Do not publish this directory.' }
    if (Get-ChildItem -LiteralPath 'dist' -Filter '*preflight*' -File -Recurse) { throw 'A private preflight file was found. Use the public release ZIP.' }
    if ((Test-Path 'engine/summary.csv') -or (Test-Path 'engine/movement.csv')) { throw 'Private reference CSV found. Use the public release ZIP.' }
    $wheel = (Get-FileHash -LiteralPath 'dist/python/cropmix-0.2.0-py3-none-any.whl' -Algorithm SHA256).Hash
    if ($wheel.ToLowerInvariant() -ne '193bcaa757136d7ae8dba6991317b66ed803a83ae0e3ed84ad7008214c81b9ab') { throw 'Unexpected Cropmix wheel. Verify this release before uploading it.' }
}

try {
    Assert-PublicFiles
    Ensure-Tool 'git' 'Git.Git' 'https://git-scm.com/download/win'
    Ensure-Tool 'gh' 'GitHub.cli' 'https://cli.github.com/'
    Write-Host "`n[1/6] GitHub authentication" -ForegroundColor Cyan
    $auth = Try-Command 'gh' @('auth','status','--hostname','github.com')
    if ($auth.Code -ne 0) {
        Write-Host 'Sign in using the GitHub browser authorization flow. No password is stored by this script.'
        Run-Command 'gh' @('auth','login','--hostname','github.com','--web','--git-protocol','https','--scopes','repo,workflow')
    }
    $account = (Read-Command 'gh' @('api','user')) | ConvertFrom-Json
    $owner = [string]$account.login
    if (-not $owner) { throw 'Unable to identify the authenticated GitHub account.' }
    $authHeaders = Read-Command 'gh' @('api','--include','user')
    if ($authHeaders -match '(?im)^x-oauth-scopes:\s*(.*?)\r?$') {
        $scopeList = ($Matches[1] -split ',' | ForEach-Object { $_.Trim() })
        if ($scopeList -notcontains 'repo' -or $scopeList -notcontains 'workflow') {
            Write-Host 'GitHub requires repository and workflow authorization. Complete the browser authorization if prompted.'
            Run-Command 'gh' @('auth','refresh','--hostname','github.com','--scopes','repo,workflow')
            $account = (Read-Command 'gh' @('api','user')) | ConvertFrom-Json
            if ($account.login -ne $owner) { throw 'Authenticated account changed. Please run the publisher again.' }
        }
    }
    $slug = "$owner/$Repository"
    $remoteUrl = "https://github.com/$slug.git"
    $expectedUrl = "https://$owner.github.io/$Repository/"
    Write-Host "`nRepository: https://github.com/$slug"
    Write-Host "Public site: $expectedUrl"
    if ($owner -ine 'israeltankam') {
        Write-Warning "You are signed in as $owner, rather than the intended israeltankam account. Verify this is correct before continuing."
    }
    Write-Host 'The release files and accompanying source code will be public on GitHub.'
    Write-Host 'The existing Cropmix Python package repository and private simulator are untouched.'
    $confirm = Read-Host 'Type PUBLISH to create/update this public website'
    if ($confirm -cne 'PUBLISH') { throw 'Publication cancelled. No repository was created or updated.' }

    Write-Host "`n[2/6] Preparing isolated repository" -ForegroundColor Cyan
    $localGit = Test-Path -LiteralPath '.git' -PathType Container
    $origin = ''
    if ($localGit) {
        $originResult = Try-Command 'git' @('remote','get-url','origin')
        if ($originResult.Code -eq 0) { $origin = $originResult.Text.Trim() }
        $branch = (Read-Command 'git' @('branch','--show-current')).Trim()
        if ($branch -ne 'main') { throw "The local branch is '$branch'. Use the main branch of the dedicated simulator repository." }
        $ssh = "git@github.com:$slug.git"
        if ($origin -and ($origin -ine $remoteUrl) -and ($origin -ine "https://github.com/$slug") -and ($origin -ine $ssh)) {
            throw "Existing origin points to a different repository. This publisher will not overwrite it."
        }
    }
    $repo = Get-Api "repos/$slug"
    if ($repo.Code -ne 0 -and -not (Is-NotFound $repo)) { throw "Unable to check repository access.`n$($repo.Text)" }
    $exists = $repo.Code -eq 0
    if ($exists) {
        $info = (Read-Command 'gh' @('api',"repos/$slug")) | ConvertFrom-Json
        if ($info.private) { throw 'A private repository already has this name. The publisher will not change its visibility. Choose another name.' }
        if (-not $origin) {
            $refs = (Read-Command 'git' @('ls-remote','--heads',$remoteUrl)).Trim()
            if ($refs) { throw "A repository already exists at https://github.com/$slug. To update it, use its existing local clone. Otherwise choose a different repository name." }
        }
    }
    if (-not $localGit) {
        Run-Command 'git' @('init','-b','main')
        # Keep commit identity and configuration local to this new repository.
        $name = [string]$account.name
        if (-not $name) { $name = $owner }
        Run-Command 'git' @('config','--local','user.name',$name)
        Run-Command 'git' @('config','--local','user.email',"$($account.id)+$owner@users.noreply.github.com")
    }

    $paths = @('.github','.gitattributes','.gitignore','LICENSE','README.md','PUBLISH_CROPMIX.bat','BUILD_LOCAL.bat','scripts','engine','tests','dist')
    Run-Command 'git' (@('add','--') + $paths)
    $staged = Read-Command 'git' @('diff','--cached','--name-only')
    foreach ($p in ($staged -split "`r?`n")) {
        if (-not $p) { continue }
        $allowed = $false
        foreach ($prefix in $paths) {
            if ($p -eq $prefix -or $p.StartsWith("$prefix/")) { $allowed = $true; break }
        }
        if (-not $allowed) { throw "Unrelated staged file '$p'. Unstage it before publishing." }
    }
    & git diff --cached --quiet
    $diffCode = $LASTEXITCODE
    if ($diffCode -eq 1) { Run-Command 'git' @('commit','-m','Publish Cropmix simulator') }
    elseif ($diffCode -ne 0) { throw 'Could not inspect staged changes.' }

    Write-Host "`n[3/6] Creating or updating the public repository" -ForegroundColor Cyan
    if (-not $exists) {
        Run-Command 'gh' @('repo','create',$slug,'--public','--description','Cropmix spatial epidemic simulator for varietal mixtures','--homepage',$expectedUrl)
    }
    if (-not $origin) { Run-Command 'git' @('remote','add','origin',$remoteUrl) }
    # Use the authenticated GitHub CLI credential for HTTPS only, without modifying global Git settings.
    # A normal push protects any existing remote history; no force push is ever used.
    Run-Command 'git' @('-c','credential.helper=','-c','credential.helper=!gh auth git-credential','push','-u','origin','main')
    $commit = (Read-Command 'git' @('rev-parse','HEAD')).Trim()
    $defaultBranch = (Read-Command 'gh' @('api',"repos/$slug",'--jq','.default_branch')).Trim()
    if ($defaultBranch -ne 'main') {
        Run-Command 'gh' @('api','--method','PATCH',"repos/$slug",'-f','default_branch=main')
    }

    Write-Host "`n[4/6] Configuring GitHub Pages" -ForegroundColor Cyan
    $pages = Get-Api "repos/$slug/pages"
    if ($pages.Code -eq 0) {
        $buildType = (Read-Command 'gh' @('api',"repos/$slug/pages",'--jq','.build_type')).Trim()
        if ($buildType -ne 'workflow') {
            Run-Command 'gh' @('api','--method','PUT',"repos/$slug/pages",'-f','build_type=workflow')
        }
    } elseif (Is-NotFound $pages) {
        Run-Command 'gh' @('api','--method','POST',"repos/$slug/pages",'-f','build_type=workflow')
    } else {
        throw "Unable to configure Pages. Open https://github.com/$slug/settings/pages and select GitHub Actions under Build and deployment.`n$($pages.Text)"
    }

    Write-Host "`n[5/6] Running validation, build and deployment on GitHub" -ForegroundColor Cyan
    $releaseId = [Guid]::NewGuid().ToString('N').Substring(0,12)
    $runTitle = "Deploy Cropmix $releaseId"
    $dispatched = $false
    for ($i=0; $i -lt 6; $i++) {
        $dispatch = Try-Command 'gh' @('workflow','run','deploy.yml','--repo',$slug,'--ref','main','-f',"release_id=$releaseId")
        if ($dispatch.Code -eq 0) { $dispatched = $true; Write-Host $dispatch.Text; break }
        Write-Host "Waiting for GitHub to register the workflow ($($i+1)/6)..."
        Start-Sleep -Seconds 5
    }
    if (-not $dispatched) { throw "Could not start the deployment. Open https://github.com/$slug/actions and run the Deploy Cropmix to GitHub Pages workflow on main.`n$($dispatch.Text)" }
    $runId = $null
    for ($i=0; $i -lt 30; $i++) {
        $runs = Try-Command 'gh' @('run','list','--repo',$slug,'--workflow','deploy.yml','--branch','main','--event','workflow_dispatch','--limit','20','--json','databaseId,displayTitle,headSha')
        if ($runs.Code -eq 0) {
            $matching = @($runs.Text | ConvertFrom-Json | Where-Object { $_.displayTitle -eq $runTitle -and $_.headSha -eq $commit })
            if ($matching.Count -gt 0) { $runId = $matching[0].databaseId; break }
        }
        Start-Sleep -Seconds 4
    }
    if (-not $runId) { throw "Deployment was requested. Check https://github.com/$slug/actions for its status. The script could not retrieve the run ID." }
    Run-Command 'gh' @('run','watch',"$runId",'--repo',$slug,'--exit-status')
    Write-Host "`n[6/6] Deployment completed" -ForegroundColor Green
    $url = (Read-Command 'gh' @('api',"repos/$slug/pages",'--jq','.html_url')).Trim()
    if (-not $url -or $url -eq 'null') { $url = $expectedUrl }
    Write-Host "Public website: $url" -ForegroundColor Green
    Write-Host "Repository: https://github.com/$slug"
    $reachable = $false
    for ($i=0; $i -lt 8; $i++) {
        try {
            $r = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 15
            if ($r.StatusCode -eq 200 -and $r.Content -match 'Spatial epidemic simulator') { $reachable = $true; break }
        } catch { }
        Start-Sleep -Seconds 5
    }
    if ($reachable) { Write-Host 'Website response verified. You can now share the URL.' -ForegroundColor Green }
    else { Write-Host 'GitHub confirmed deployment. Public CDN propagation may take a few more minutes.' }
    Start-Process $url
    exit 0
} catch {
    Write-Host "`n$($_.Exception.Message)" -ForegroundColor Red
    Write-Host 'No force push or visibility change was attempted. Fix the issue and rerun the publisher.'
    exit 1
}
