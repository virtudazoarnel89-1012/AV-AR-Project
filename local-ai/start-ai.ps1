# Starts the local AI engine for AR-AV on http://127.0.0.1:8081 (this computer only).
# Keep the window open while you use AI briefings; close it to stop the AI and free the memory.
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$port = 8081
try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 -Uri "http://127.0.0.1:$port/health"
    if ($r.StatusCode -eq 200) {
        Write-Host "A local AI engine is already running on port $port (for example from AV AI Assistant). AR-AV will use it." -ForegroundColor Green
        exit 0
    }
} catch { }
$exe = Join-Path $here 'engine\llamafile.exe'
$model = Get-ChildItem -Path (Join-Path $here 'models') -Filter '*.gguf' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 1
if (-not (Test-Path $exe) -or -not $model) {
    Write-Host 'The local AI is not set up yet. Double-click Setup-AI.bat first.' -ForegroundColor Red
    exit 1
}
$cores = (Get-CimInstance Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum
$threads = [math]::Max(1, [int]$cores)
Write-Host "Starting local AI ($($model.Name), $threads threads) on http://127.0.0.1:$port ..." -ForegroundColor Yellow
Write-Host 'It is ready when you see "server is listening". Keep this window open; close it to stop the AI.'
Write-Host ''
& $exe --server --nologo --no-webui --host 127.0.0.1 --port $port -m $model.FullName -t $threads -np 1 --gpu disable -ngl 0 -c 4096 --alias ar-av-local
