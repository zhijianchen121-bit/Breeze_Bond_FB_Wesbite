# Run with PowerShell 7 on the authorised Breeze staff computer.
param(
  [Parameter(Mandatory)][ValidatePattern('^BC-[a-fA-F0-9]{16}$')][string]$Reference,
  [Parameter(Mandatory)][ValidateRange(0.50,999999.99)][decimal]$AmountAUD,
  [Parameter(Mandatory)][ValidateLength(1,220)][string]$ServiceDetails
)
$ErrorActionPreference = 'Stop'
$cents = $AmountAUD * 100
if ([decimal]::Truncate($cents) -ne $cents) { throw 'The agreed AUD price can have up to two decimal places.' }
Add-Type -AssemblyName System.Security
$protectedFile = 'D:\codex\private\Breeze\stripe-live.dpapi'
$buffer = [Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($protectedFile), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
try { $key = ([Text.Encoding]::UTF8.GetString($buffer) | ConvertFrom-Json).secret } finally { [Array]::Clear($buffer,0,$buffer.Length) }
if (!$key.StartsWith('sk_live_')) { throw 'Breeze live credentials are required.' }
$mac = [Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($key))
try { $auth = [Convert]::ToHexString($mac.ComputeHash([Text.Encoding]::UTF8.GetBytes('breeze-staff-bond-final'))).ToLowerInvariant() } finally { $mac.Dispose() }
$payload = @{ref=$Reference.ToUpperInvariant(); amount=[int]$cents; detail=$ServiceDetails.Trim()} | ConvertTo-Json -Compress
$result = Invoke-RestMethod 'https://breeze-bond-cleaning-preview.cosmicmica4.chatgpt.site/api/staff/bond-final' -Method Post -Headers @{Authorization="Bearer $auth"} -ContentType 'application/json; charset=utf-8' -Body $payload
$result.url
