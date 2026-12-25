# APA.AI — Smoke Test cho giai doan POC (chay o che do MOCK_MODE, khong can Cookie/Key that)
# Cach chay:
#   cd D:\EDURA\APABOT
#   .\scripts\smoke-test.ps1

$ErrorActionPreference = "Stop"
$Token = "change-me-strong-random-token-32chars"
$Headers = @{ "X-Service-Token" = $Token; "Content-Type" = "application/json" }

Write-Host "`n=== 1. KIEM TRA HEALTH 3 SERVICE ===" -ForegroundColor Cyan
Invoke-RestMethod -Uri "http://localhost:8000/health" | ConvertTo-Json -Compress
Invoke-RestMethod -Uri "http://localhost:8001/health" | ConvertTo-Json -Compress
Invoke-RestMethod -Uri "http://localhost:8002/health" | ConvertTo-Json -Compress

Write-Host "`n=== 2. KIEM TRA CAPABILITY MATRIX (FB DM PHAI BI KHOA) ===" -ForegroundColor Cyan
Invoke-RestMethod -Uri "http://localhost:8000/capabilities" -Headers $Headers | ConvertTo-Json -Depth 5

Write-Host "`n=== 3. TEST LOC TRIGGER: TIN THUONG KHONG GOI @APA.ai (PHAI BO QUA) ===" -ForegroundColor Cyan
$ts = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$resNoTrigger = Invoke-RestMethod -Method Post -Uri "http://localhost:8002/mock/inbound" -Headers $Headers -Body (@{
    conversation_id = "zalo-group-autocad-apa"
    conversation_type = "group"
    sender_id = "hv-test-01"
    message_id = "msg-no-trigger-$ts"
    content = "Chao moi nguoi, toi nay may gio hoc nhi?"
} | ConvertTo-Json)
$resNoTrigger | ConvertTo-Json -Depth 4

Write-Host "`n=== 4. TEST GOM TIN (DEBOUNCE) + CHONG TRUNG (IDEMPOTENCY) ===" -ForegroundColor Cyan
$dupId = "msg-trigger-$ts"
$r1 = Invoke-RestMethod -Method Post -Uri "http://localhost:8002/mock/inbound" -Headers $Headers -Body (@{
    conversation_id = "zalo-group-autocad-apa"
    conversation_type = "group"
    sender_id = "hv-test-01"
    message_id = $dupId
    content = "@APA.ai cho em hoi AutoCAD 2024 bi loi font dau hoi cham"
} | ConvertTo-Json)
Write-Host "Tin 1 (trigger):" ($r1 | ConvertTo-Json -Compress)

$r2 = Invoke-RestMethod -Method Post -Uri "http://localhost:8002/mock/inbound" -Headers $Headers -Body (@{
    conversation_id = "zalo-group-autocad-apa"
    conversation_type = "group"
    sender_id = "hv-test-01"
    message_id = $dupId
    content = "@APA.ai cho em hoi AutoCAD 2024 bi loi font dau hoi cham"
} | ConvertTo-Json)
Write-Host "Tin 2 (gui trung message_id -> phai bi chan):" ($r2 | ConvertTo-Json -Compress)

$r3 = Invoke-RestMethod -Method Post -Uri "http://localhost:8002/mock/inbound" -Headers $Headers -Body (@{
    conversation_id = "zalo-group-autocad-apa"
    conversation_type = "group"
    sender_id = "hv-test-01"
    message_id = "msg-part2-$ts"
    content = "em da thu cai lai van bi loi chu a"
} | ConvertTo-Json)
Write-Host "Tin 3 (nha roi rac cung nguoi -> duoc gom chung):" ($r3 | ConvertTo-Json -Compress)

Write-Host "`n=== 5. TEST CHAN HOC PHI / THONG TIN NHAY CAM TRONG NHOM FB ===" -ForegroundColor Cyan
$rSensitive = Invoke-RestMethod -Method Post -Uri "http://localhost:8001/mock/inbound" -Headers $Headers -Body (@{
    conversation_id = "fb-group-photoshop-k125"
    conversation_type = "group"
    sender_id = "hv-fb-02"
    message_id = "msg-sensitive-$ts"
    content = "@APA.ai cho em hoi hoc phi khoa sau bao nhieu a?"
} | ConvertTo-Json)
Write-Host "Tin hoi hoc phi trong nhom FB:" ($rSensitive | ConvertTo-Json -Compress)

Write-Host "`n=== 6. DOI 10 GIAY DE CELERY WORKER XU LY DEBOUNCE + GOI OPENROUTER AI ===" -ForegroundColor Yellow
Start-Sleep -Seconds 10
Write-Host "--- AI RESPONSES ---" -ForegroundColor Green
Invoke-RestMethod -Uri "http://localhost:8000/ai-responses" -Headers $Headers | ConvertTo-Json -Depth 5
Write-Host "--- SUPPORT TICKETS ---" -ForegroundColor Green
Invoke-RestMethod -Uri "http://localhost:8000/tickets" -Headers $Headers | ConvertTo-Json -Depth 5

Write-Host "`nHOAN TAT SMOKE TEST! Xem chi tiet log xu ly bang lenh: docker compose logs -f celery-worker" -ForegroundColor Green
