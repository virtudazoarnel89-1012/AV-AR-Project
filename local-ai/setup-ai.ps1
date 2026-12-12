# AR-AV local AI - one-time setup (Windows 10/11, 64-bit).
# Downloads llamafile 0.10.5 and the Qwen2.5-3B-Instruct model, and checks both SHA-256 checksums.
# Internet is needed only for this download (github.com and huggingface.co).
# Compatible with Windows PowerShell 5.1.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$here = $PSScriptRoot
$items = @(
    @{ Name = 'llamafile 0.10.5 (AI engine)'
       Url = 'https://github.com/mozilla-ai/llamafile/releases/download/0.10.5/llamafile-0.10.5'
       Dest = (Join-Path $here 'engine\llamafile.exe'); Size = 350768862
       Sha256 = '417bcc3348cd5162c2751812fc0ea2f6e79e89e7be6f17e8401ed95de2ed4246' },
    @{ Name = 'Qwen2.5-3B-Instruct Q4_K_M (AI model)'
       Url = 'https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf'
       Dest = (Join-Path $here 'models\qwen2.5-3b-instruct-q4_k_m.gguf'); Size = 2104932768
       Sha256 = '626b4a6678b86442240e33df819e00132d3ba7dddfe1cdc4fbb18e0a9615c62d' }
)

function Test-Good($item) {
    if (-not (Test-Path -LiteralPath $item.Dest)) { return $false }
    if ((Get-Item -LiteralPath $item.Dest).Length -ne $item.Size) { return $false }
    Write-Host "    Checking SHA-256 of $(Split-Path $item.Dest -Leaf) ..."
    return ((Get-FileHash -Algorithm SHA256 -LiteralPath $item.Dest).Hash.ToLowerInvariant() -eq $item.Sha256)
}

Write-Host ''
Write-Host '  AR-AV local AI setup' -ForegroundColor Yellow
Write-Host '  Downloads about 2.3 GB once. After that the AI briefing works without internet.'
foreach ($item in $items) {
    Write-Host ''
    Write-Host "==> $($item.Name)" -ForegroundColor Yellow
    New-Item -ItemType Directory -Force -Path (Split-Path $item.Dest) | Out-Null
    if (Test-Good $item) { Write-Host '    [OK] already present and verified' -ForegroundColor Green; continue }
    $part = "$($item.Dest).part"
    Write-Host "    Downloading from $($item.Url)"
    $curl = Join-Path $env:SystemRoot 'System32\curl.exe'
    $ok = $false
    if (Test-Path $curl) { & $curl -L --fail --retry 5 --retry-delay 3 -C - -o $part $item.Url; $ok = ($LASTEXITCODE -eq 0) }
    if (-not $ok) {
        Import-Module BitsTransfer
        if (Test-Path $part) { Remove-Item $part -Force }
        Start-BitsTransfer -Source $item.Url -Destination $part
    }
    if ((Get-Item -LiteralPath $part).Length -ne $item.Size) { throw 'Download incomplete. Run Setup-AI.bat again to resume.' }
    Write-Host '    Verifying SHA-256 checksum ...'
    $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $part).Hash.ToLowerInvariant()
    if ($hash -ne $item.Sha256) { Remove-Item -LiteralPath $part -Force; throw "Checksum mismatch ($hash). The file was deleted for safety." }
    Move-Item -LiteralPath $part -Destination $item.Dest -Force
    Write-Host '    [OK] downloaded and verified' -ForegroundColor Green
}
$exe = $items[0].Dest
Unblock-File -LiteralPath $exe -ErrorAction SilentlyContinue
$ErrorActionPreference = 'Continue'
$ver = (& $exe --version 2>&1 | Select-Object -First 1) -as [string]
if ($ver -match '0\.10\.5') { Write-Host "    [OK] engine runs: $ver" -ForegroundColor Green }
else { Write-Host "    [!] The engine did not answer as expected ($ver). If antivirus blocked llamafile.exe, allow it (see local-ai\README.md)." -ForegroundColor DarkYellow }
Write-Host ''
Write-Host '  Done. Start the AI with Start-AI.bat whenever you want AI briefings.' -ForegroundColor Green
