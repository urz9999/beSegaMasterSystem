$bytes = [System.IO.File]::ReadAllBytes((Get-Item "roms/Paperboy (E) [!].sms").FullName)
Write-Host "ROM at 0x03ce:"
for($i = 0; $i -lt 16; $i++) {
    Write-Host ("{0:X2} " -f $bytes[0x03ce + $i]) -NoNewline
}
Write-Host ""
