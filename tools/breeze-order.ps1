param(
 [Parameter(Mandatory)][ValidateSet('create','hold','review','link','list','import')][string]$Action,
 [ValidatePattern('^[A-Za-z0-9-]{1,50}$')][string]$Order='list',
 [string]$Description,
 [ValidateRange(0,99999999)][int]$AmountCents=0
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
$folder='D:\codex\private\Breeze'
$keyFile=Join-Path $folder 'stripe-live.dpapi'
function Unseal($path) {
 $b=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($path),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
 try { [Text.Encoding]::UTF8.GetString($b)|ConvertFrom-Json } finally {[Array]::Clear($b,0,$b.Length)}
}
function Seal($path,$object) {
 $b=[Text.Encoding]::UTF8.GetBytes(($object|ConvertTo-Json -Compress))
 try {$protected=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[IO.File]::WriteAllBytes("$path.new",$protected);[IO.File]::Move("$path.new",$path,$true)} finally {[Array]::Clear($b,0,$b.Length)}
}
$secret=(Unseal $keyFile).secret
if (!$secret.StartsWith('sk_live_')) {throw 'Live Stripe credentials required.'}
if ($Action -ne 'list' -and $Order -eq 'list'){throw 'Supply the order reference.'}
if ($Action -in 'list','import') {
 $hmac=[Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($secret))
 try {$staff=[Convert]::ToHexString($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes('breeze-staff-bookings'))).ToLowerInvariant()}finally{$hmac.Dispose()}
 $uri='https://breeze-bond-cleaning-preview.cosmicmica4.chatgpt.site/api/staff/bookings'
 if($Action -eq 'list'){(Invoke-RestMethod $uri -Headers @{Authorization="Bearer $staff"}).orders;return}
 $record=Invoke-RestMethod ($uri+'?order='+$Order) -Headers @{Authorization="Bearer $staff"}
}
function Stripe($path,$body,$key) {
 $headers=@{Authorization="Bearer $secret"}
 if ($null -eq $body) {return Invoke-RestMethod -Uri "https://api.stripe.com/v1/$path" -Headers $headers}
 if($key){$headers['Idempotency-Key']=$key}
 Invoke-RestMethod -Method Post -Uri "https://api.stripe.com/v1/$path" -Headers $headers -ContentType 'application/x-www-form-urlencoded' -Body $body
}
$orders=Join-Path $folder 'orders'
[void][IO.Directory]::CreateDirectory($orders)
$file=Join-Path $orders "$Order.dpapi"
$lock=[IO.File]::Open("$file.lock",'OpenOrCreate','ReadWrite','None')
try {
 if ($Action -eq 'import') {
   Seal $file @{token=$record.token;customer=$record.customer;setup=$record.setup;description=$record.details.home}
   $record.details
   return
 }
 if ($Action -eq 'create' -and !(Test-Path $file)) {
   if (!$Description) { throw 'Specify the agreed service scope.' }
   $token=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant()
   Seal $file @{token=$token;customer='';setup='';description=$Description}
 }
 $state=Unseal $file
 if ($Action -eq 'create' -and !$state.setup) {
   if(!$state.customer){
     $c=Stripe 'customers' @{'metadata[breeze_order]'=$Order} "breeze-customer-$($state.token.Substring(0,16))"
     $state.customer=$c.id;Seal $file $state
   }
   $hash=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes($state.token))).ToLowerInvariant()
   $params=@{customer=$state.customer;usage='off_session';'payment_method_types[]'='card';'metadata[breeze_order]'=$Order;'metadata[breeze_description]'=$state.description;'metadata[breeze_access]'=$hash;'metadata[breeze_revision]'='1';'metadata[breeze_stage]'='setup'}
   $setup=Stripe 'setup_intents' $params "breeze-setup-$($state.customer)"
   $state.setup=$setup.id;Seal $file $state
 }
 if (!$state.setup) {throw 'Finish creating this order first.'}
 if ($Action -in 'hold','review') {
   if($AmountCents -le 0 -or !$Description){throw 'Supply an amount in AUD cents and a customer-readable scope.'}
   $setup=Stripe "setup_intents/$($state.setup)" $null
   if($setup.status -ne 'succeeded'){throw 'Customer must save a card first.'}
   $m=$setup.metadata
   if($m.breeze_stage -eq 'review'){throw 'Final review has already been issued.'}
   $ids=@($m.breeze_holds -split ',' | Where-Object {$_})
   $available=0
   foreach($id in $ids){
     $pi=Stripe "payment_intents/$id" $null
     if($pi.status -ne 'requires_capture'){throw 'Existing hold is pending, expired or no longer available. Review it in Stripe.'}
     $available+=$pi.amount_capturable
   }
   $revision=1+[int]$m.breeze_revision
   $patch=@{'metadata[breeze_stage]'=$Action;'metadata[breeze_revision]'="$revision";'metadata[breeze_amount]'="$AmountCents";'metadata[breeze_description]'=$Description}
   if($Action -eq 'hold'){
     $params=@{amount="$AmountCents";currency='aud';customer=$state.customer;payment_method=$setup.payment_method;capture_method='manual';'payment_method_types[]'='card';'metadata[breeze_ref]'=$state.setup;description=$Description}
     $pi=Stripe 'payment_intents' $params "breeze-hold-$($state.setup)-$revision"
     $patch['metadata[breeze_holds]']=(@($ids)+$pi.id) -join ','
   } elseif($available -lt $AmountCents){throw 'Final price exceeds available holds. Obtain customer approval for an additional hold first.'}
   $null=Stripe "setup_intents/$($state.setup)" $patch "breeze-stage-$($state.setup)-$revision"
 }
 'https://breeze-bond-cleaning-preview.cosmicmica4.chatgpt.site/#order='+$state.setup+'&access='+$state.token
} finally {$lock.Dispose()}
