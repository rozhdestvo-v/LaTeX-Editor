param([string]$Project = '.', [string[]]$Image = @())
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath $Project).Path
if (!(Test-Path -LiteralPath (Join-Path $root '.git') -PathType Container)) {
    throw 'Select the root of a full Git checkout with a .git directory.'
}
if ((git -C $root rev-parse --is-shallow-repository) -ne 'false' -or $LASTEXITCODE) {
    throw 'Full Git history required.'
}
$semgrep = 'semgrep/semgrep@sha256:7addb2e70ff1a67e571b3b5ace219c6148b3cb0ba533008a6e1cf5d6ef164402'
$trivy = 'aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36'
$leaks = 'zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f'
$source = @('-v', "${root}:/src:ro", '-w', '/src')
$cache = 'codex-release-trivy:/root/.cache/trivy'
function Invoke-ReleaseCheck {
    param([string]$Name, [string[]]$Options)
    Write-Host "Checking $Name"
    docker run --rm @Options
    if ($LASTEXITCODE -ne 0) { throw "$Name failed (exit $LASTEXITCODE). Release blocked." }
}
# Keep only the upstream Gitleaks binary and install patched Git packages.
@"
FROM $leaks AS upstream
FROM alpine@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2
RUN apk upgrade --no-cache && apk add --no-cache git && git config --system --add safe.directory /src
COPY --from=upstream /usr/bin/gitleaks /usr/bin/gitleaks
ENTRYPOINT ["gitleaks"]
"@ | docker build --quiet -t codex-release-gitleaks:8.30.1 -
if ($LASTEXITCODE) { throw 'Gitleaks build failed' }
$leaks = 'codex-release-gitleaks:8.30.1'
foreach ($mode in 'git','dir') {
    Invoke-ReleaseCheck "Gitleaks $mode" ($source + @('--network','none',$leaks,$mode,'--redact=100','--no-banner','.'))
}
Invoke-ReleaseCheck 'Semgrep' ($source + @($semgrep,'semgrep','scan','--config','p/ci','--metrics=off','--disable-version-check','--error','--strict','--quiet','.'))
$policy = @('--scanners','vuln','--severity','CRITICAL','--exit-code','1','--no-progress','--offline-scan')
Invoke-ReleaseCheck 'Trivy filesystem' ($source + @('-v',$cache,$trivy,'fs') + $policy + '.')
foreach ($tag in $Image) {
    if (!$tag -or $tag.StartsWith('-')) { throw 'Invalid image name' }
    $folder = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString()))
    $archive = Join-Path $folder.FullName 'image.tar'
    try {
        docker image save -o $archive $tag
        if ($LASTEXITCODE) { throw 'Cannot export local image' }
        Invoke-ReleaseCheck 'Trivy image' (@('-v',$cache,'-v',"${archive}:/image.tar:ro",$trivy,'image','--input','/image.tar') + $policy)
    } finally {
        if (Test-Path -LiteralPath $archive) { Remove-Item -LiteralPath $archive }
        $folder.Delete()
    }
}
if (!$Image.Count) { Write-Host 'No image specified. Container images were not checked.' }
Write-Host 'Selected checks passed.'
