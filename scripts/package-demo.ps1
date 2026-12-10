[CmdletBinding()]
param(
    [string]$OutputDirectory = (Join-Path $PSScriptRoot '..\dist')
)

$ErrorActionPreference = 'Stop'
$project = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$publicFiles = @(
    'DEMO-QUICKSTART.txt'
    'index.html'
    'style.css'
    'closeout-data.js'
    'closeout-export.js'
    'closeout.js'
    'revisions.js'
    'pilot-timer.js'
    'sample-clean.csv'
    'sample-corrected.csv'
    'sample-errors.csv'
)
$sources = foreach ($name in $publicFiles) {
    $file = Join-Path $project $name
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
        throw "Missing demo file: $name"
    }
    $file
}

$destination = [IO.Path]::GetFullPath($OutputDirectory)
New-Item -ItemType Directory -Path $destination -Force | Out-Null
$archive = Join-Path $destination 'restaurant-closeout-demo.zip'
Compress-Archive -LiteralPath $sources -DestinationPath $archive -Force
Write-Output $archive
