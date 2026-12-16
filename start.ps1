$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$node = Join-Path (Split-Path $root -Parent) "deps\node\node.exe"
if (-not (Test-Path $node)) { $node = "node" }

try {
  $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:3200/api/health" -TimeoutSec 3
  if ($r.StatusCode -eq 200) {
    Write-Output "出题工作台已在运行：http://127.0.0.1:3200"
    exit 0
  }
} catch {}

New-Item -ItemType Directory -Force -Path (Join-Path $root "logs") | Out-Null
$p = Start-Process -FilePath $node -ArgumentList "`"$root\server.js`"" -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput "$root\logs\out.log" -RedirectStandardError "$root\logs\err.log"
Start-Sleep -Seconds 2

try {
  $r = Invoke-WebRequest -UseBasicParsing "http://127.0.0.1:3200/api/health" -TimeoutSec 5
  Write-Output "已启动 PID=$($p.Id)：http://127.0.0.1:3200"
} catch {
  Write-Output "启动失败，请查看 $root\logs\err.log"
}