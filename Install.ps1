param(
    [Parameter(Mandatory = $true)][string]$SillyTavernPath,
    [string]$BackupDirectory
)

$ErrorActionPreference = 'Stop'
$source = $PSScriptRoot
$target = (Resolve-Path -LiteralPath $SillyTavernPath).ProviderPath
$backend = Join-Path $target 'plugins/chatgpt-plan'
$package = Get-Content -LiteralPath (Join-Path $target 'package.json') -Raw | ConvertFrom-Json
if ($package.version -ne '1.19.1' -or !(Test-Path -LiteralPath (Join-Path $target 'src/plugin-loader.js'))) {
    throw 'This installer targets SillyTavern 1.19.1.'
}

$readConfig = @'
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const root = process.argv[1];
const { parse } = require(require.resolve('yaml', { paths: [root] }));
const config = parse(readFileSync(resolve(root, 'config.yaml'), 'utf8'));
if (config.listen || config.enableUserAccounts || config.disableCsrfProtection || config.enableCorsProxy || config.extensions?.enabled === false) {
    throw new Error('Enable UI extensions and use the local single-user configuration with CSRF enabled.');
}
process.stdout.write(JSON.stringify({ dataRoot: resolve(root, config.dataRoot || './data'), enabled: config.enableServerPlugins === true }));
'@
$configJson = & node.exe -e $readConfig $target
if ($LASTEXITCODE -ne 0) { throw 'Could not verify the SillyTavern local configuration.' }
$config = $configJson | ConvertFrom-Json
$userData = (Resolve-Path -LiteralPath (Join-Path $config.dataRoot 'default-user')).ProviderPath
$extensions = Join-Path $userData 'extensions'
$name = 'chatgpt-plan-usage'
$extension = Join-Path $extensions $name
if ((Test-Path -LiteralPath $extension) -or (Test-Path -LiteralPath (Join-Path $target "public/scripts/extensions/third-party/$name"))) {
    throw 'The ChatGPT Plan Usage UI extension is already installed.'
}

$isMigration = Test-Path -LiteralPath (Join-Path $backend 'index.mjs')
$patchName = if ($isMigration) { 'migrate-0.1.0.patch' } else { 'bridge-1.19.1.patch' }
$patch = Join-Path $source $patchName
$files = if ($isMigration) {
    'public/index.html', 'public/scripts/openai.js', 'public/scripts/chatgpt-plan.js'
} else {
    'public/script.js', 'public/scripts/openai.js'
}

function Invoke-Checked {
    param([string]$Program, [string[]]$Arguments)
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program returned exit code $LASTEXITCODE." }
}

function Get-ChatSnapshot {
    foreach ($user in Get-ChildItem -LiteralPath $config.dataRoot -Directory) {
        foreach ($name in 'chats', 'group chats') {
            $directory = Join-Path $user.FullName $name
            if (!(Test-Path -LiteralPath $directory -PathType Container)) { continue }
            foreach ($file in Get-ChildItem -LiteralPath $directory -Recurse -File) {
                [pscustomobject]@{
                    Path = $file.FullName
                    Size = $file.Length
                    Hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
                }
            }
        }
    }
}

function Remove-CreatedFolder {
    param([string]$Path, [string]$Parent)
    $resolved = (Resolve-Path -LiteralPath $Path).ProviderPath
    $expectedParent = (Resolve-Path -LiteralPath $Parent).ProviderPath
    if ((Split-Path -Parent $resolved) -ne $expectedParent -or (Split-Path -Leaf $resolved) -notin @('chatgpt-plan', 'chatgpt-plan-usage') -or
        ((Get-Item -LiteralPath $resolved).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Could not verify the cleanup path.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}

Invoke-Checked git.exe @('-C', $target, 'apply', '--check', $patch)
if (!$BackupDirectory) { $BackupDirectory = Join-Path $target "backups/chatgpt-plan-ui-$(Get-Date -Format 'yyyyMMdd-HHmmss')" }
if (Test-Path -LiteralPath $BackupDirectory) { throw 'The backup directory already exists.' }
foreach ($file in $files) {
    $backupFile = Join-Path $BackupDirectory $file
    $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupFile)
    Copy-Item -LiteralPath (Join-Path $target $file) -Destination $backupFile
}

$before = @(Get-ChatSnapshot | Sort-Object Path)
$createdBackend = $false
$createdExtension = $false
$applied = $false
try {
    if (!$isMigration) {
        $null = New-Item -ItemType Directory -Path $backend
        $createdBackend = $true
        foreach ($item in Get-ChildItem -LiteralPath (Join-Path $source 'plugin') -Force) {
            Copy-Item -LiteralPath $item.FullName -Destination $backend -Recurse
        }
        Invoke-Checked npm.cmd @('--prefix', $backend, 'ci', '--ignore-scripts', '--no-audit', '--no-fund')
        Invoke-Checked npm.cmd @('--prefix', $backend, 'run', 'setup')
    }

    $null = New-Item -ItemType Directory -Path $extension
    $createdExtension = $true
    $extensionSource = Join-Path $source $name
    foreach ($item in Get-ChildItem -LiteralPath $extensionSource -File | Where-Object Name -ne 'manifest.json') {
        Copy-Item -LiteralPath $item.FullName -Destination $extension
    }
    $icon = if ($isMigration) {
        Join-Path $target 'public/scripts/chatgpt-plan/chatgpt-button-white-21.svg'
    } else {
        Join-Path $backend 'devkit/assets/brand/chatgpt-button-white-21.svg'
    }
    Copy-Item -LiteralPath $icon -Destination $extension
    Invoke-Checked git.exe @('-C', $target, 'apply', $patch)
    $applied = $true
    Copy-Item -LiteralPath (Join-Path $extensionSource 'manifest.json') -Destination $extension

    $after = @(Get-ChatSnapshot | Sort-Object Path)
    if ($before.Count -ne $after.Count -or ($before.Count -and (Compare-Object $before $after -Property Path, Size, Hash))) {
        throw 'A chat file changed while installation was running. Installation will roll back its own files.'
    }
} catch {
    if ($createdExtension) { Remove-CreatedFolder -Path $extension -Parent $extensions }
    if ($applied) { Invoke-Checked git.exe @('-C', $target, 'apply', '--reverse', $patch) }
    if ($createdBackend) { Remove-CreatedFolder -Path $backend -Parent (Join-Path $target 'plugins') }
    throw
}

Write-Output "Installed ChatGPT Plan Usage as a local UI extension. Verified $($after.Count) chat files by SHA-256."
if (!$config.enabled) { Write-Output 'Set enableServerPlugins: true in config.yaml and restart SillyTavern.' }
