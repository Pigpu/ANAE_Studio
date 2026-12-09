param(
    [switch]$SkipBuild,
    [string]$ResultsFile = 'results-engine.json'
)

# ANAE native engine - rebuild + hard self-check + evidence collection (M2.5-05/05a/05b)
#
#   1. builds the Windows native binaries, the Windows shared library and the
#      wasm32-wasi engine (build.ps1)
#   2. runs anae-selfcheck.exe, which writes
#        work/m2-5-native-engine/selfcheck/plans/*.json
#        work/m2-5-native-engine/selfcheck/results-selfcheck.json
#   3. renders the self-check plans through the offline runner, storing WAVs and
#      the one-line JSON reports under work/m2-5-native-engine/evidence/
#   4. merges the build fingerprints, per-check readings, module coverage and
#      runner reports into
#        work/m2-5-native-engine/results-engine.json   (default)
#      The 05a repair writes results-engine-05a.json:
#        powershell -File packages/native-engine/selfcheck.ps1 -ResultsFile results-engine-05a.json
#      The 05b swap-duration repair writes results-engine-05b.json the same way.
#
# Usage:
#   powershell -File packages/native-engine/selfcheck.ps1 [-SkipBuild] [-ResultsFile NAME]
$ErrorActionPreference = 'Continue'  # native stderr is a normal diagnostic on Windows PowerShell 5.1
$PSNativeCommandUseErrorActionPreference = $false

$here = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $here '..\..')).Path
$work = Join-Path $repo 'work\m2-5-native-engine'
$buildDir = Join-Path $work 'build'
$selfcheckDir = Join-Path $work 'selfcheck'
$planDir = Join-Path $selfcheckDir 'plans'
$evidenceDir = Join-Path $work 'evidence'
$logDir = Join-Path $work 'logs'
New-Item -ItemType Directory -Force -Path $buildDir, $selfcheckDir, $planDir, $evidenceDir, $logDir | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$log = Join-Path $logDir "selfcheck-$stamp.log"

if (-not $SkipBuild) {
    & (Join-Path $here 'build.ps1')
}

$runner = Join-Path $buildDir 'anae-native-run.exe'
$selfcheck = Join-Path $buildDir 'anae-selfcheck.exe'
if (-not (Test-Path -LiteralPath $runner) -or -not (Test-Path -LiteralPath $selfcheck)) {
    throw 'build artifacts are missing; run build.ps1 first (or omit -SkipBuild)'
}

# 1) Hard self-check (acceptance checks + explicit-error checks).
#    Clear generated plans first so a stale unsupported-* fixture from an older
#    build can never be picked up again.
Get-ChildItem -LiteralPath $planDir -Filter '*.json' -File -ErrorAction SilentlyContinue | Remove-Item -Force
$selfcheckRaw = & $selfcheck $work 2>&1
$selfcheckExit = $LASTEXITCODE
$selfcheckRaw | Tee-Object -FilePath $log -Append
if (-not (Test-Path -LiteralPath (Join-Path $selfcheckDir 'results-selfcheck.json'))) {
    throw "selfcheck did not write results-selfcheck.json (exit $selfcheckExit)"
}
$selfcheckJson = Get-Content -Raw -LiteralPath (Join-Path $selfcheckDir 'results-selfcheck.json') | ConvertFrom-Json
$buildJson = Get-Content -Raw -LiteralPath (Join-Path $buildDir 'build.json') | ConvertFrom-Json

# anae-selfcheck emits the nested check readings as JSON strings (the C++ side
# builds its own JSON); turn them into real objects for the merged reading.
$selfcheckChecks = [ordered]@{}
foreach ($property in $selfcheckJson.checks.PSObject.Properties) {
    $value = $property.Value
    if ($value -is [string] -and $value.TrimStart().StartsWith('{')) {
        $value = $value | ConvertFrom-Json
    }
    $selfcheckChecks[$property.Name] = $value
}

function Get-ComparisonSnapshot([string]$fileName) {
    $path = Join-Path $work $fileName
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    $document = Get-Content -Raw -LiteralPath $path | ConvertFrom-Json
    $entries = New-Object System.Collections.ArrayList
    foreach ($comparison in $document.comparisons) {
        $difference = $comparison.difference
        $steady = $null
        if ($comparison.steadyWindow -and $comparison.steadyWindow.difference) {
            $steadyDifference = $comparison.steadyWindow.difference
            $steady = [ordered]@{
                differentSamples = $steadyDifference.differentSamples
                samplesCompared = $steadyDifference.samplesCompared
                maxAbsDifferenceLsb = $steadyDifference.maxAbsDifferenceLsb
                rmsDifferenceLsb = $steadyDifference.rmsDifferenceLsb
            }
        }
        $null = $entries.Add([ordered]@{
            name = $comparison.name
            ok = $comparison.ok
            withinTolerance = $comparison.verdict.withinTolerance
            byteIdentical = $comparison.verdict.byteIdentical
            differentSamples = $difference.differentSamples
            samplesCompared = $difference.samplesCompared
            differentPercent = $difference.differentPercent
            maxAbsDifferenceLsb = $difference.maxAbsDifferenceLsb
            meanAbsDifferenceLsb = $difference.meanAbsDifferenceLsb
            rmsDifferenceLsb = $difference.rmsDifferenceLsb
            steadyWindow = $steady
        })
    }
    return [ordered]@{
        file = $fileName
        mode = $document.mode
        generatedAt = $document.generatedAt
        summary = $document.summary
        firstNativeRun = $document.firstNativeRun
        comparisons = $entries
    }
}

# 2) Offline runner evidence: one WAV + one JSON line per plan.
$runnerEvidence = New-Object System.Collections.ArrayList
$runnerLog = Join-Path $evidenceDir "runner-$stamp.jsonl"

function Get-ReportLine($raw) {
    $line = ''
    foreach ($entry in $raw) {
        $text = "$entry"
        if ($text.TrimStart().StartsWith('{')) { $line = $text }
    }
    return $line
}

function Invoke-RunnerEvidence([string]$label, [string]$planPath, [string]$wavName, [string[]]$extraArgs = @()) {
    $argv = @($planPath, (Join-Path $evidenceDir $wavName)) + $extraArgs
    $raw = & $runner @argv 2>&1
    $code = $LASTEXITCODE
    $line = Get-ReportLine $raw
    if ($line -eq '') { throw "runner produced no JSON line for $label" }
    $report = $line | ConvertFrom-Json
    $report | Add-Member -NotePropertyName group -NotePropertyValue $label
    $report | Add-Member -NotePropertyName exitCode -NotePropertyValue $code
    $null = $runnerEvidence.Add($report)
    $line | Tee-Object -FilePath $runnerLog -Append
    if ($code -ne 0) { throw "runner failed for $label (exit $code)" }
    return $report
}

if (Test-Path -LiteralPath (Join-Path $planDir 'minimal.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:minimal' (Join-Path $planDir 'minimal.json') 'minimal.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'shared-modulation.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:shared-modulation' (Join-Path $planDir 'shared-modulation.json') 'shared-modulation.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'events.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:events' (Join-Path $planDir 'events.json') 'events.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'events-same-frame.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:events-same-frame' (Join-Path $planDir 'events-same-frame.json') 'events-same-frame.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'sample-two-instances.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:sample-two-instances' (Join-Path $planDir 'sample-two-instances.json') 'sample-two-instances.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'sample-one-shot.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:sample-one-shot' (Join-Path $planDir 'sample-one-shot.json') 'sample-one-shot.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'two-instances-a.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:two-instances-a' (Join-Path $planDir 'two-instances-a.json') 'two-instances-a.wav'
}
if (Test-Path -LiteralPath (Join-Path $planDir 'performance.json')) {
    $null = Invoke-RunnerEvidence 'selfcheck:performance' (Join-Path $planDir 'performance.json') 'performance.wav'
}
if ((Test-Path -LiteralPath (Join-Path $planDir 'swap-a.json')) -and (Test-Path -LiteralPath (Join-Path $planDir 'swap-b.json'))) {
    $null = Invoke-RunnerEvidence 'selfcheck:swap' (Join-Path $planDir 'swap-a.json') 'swap.wav' @(
        '--swap', (Join-Path $planDir 'swap-b.json'), '--swap-block', '4')
}
# 05a new modules + swap continuity plans: one WAV + JSON line each.
Get-ChildItem -LiteralPath $planDir -Filter 'new-module-*.json' -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object {
    $null = Invoke-RunnerEvidence ('selfcheck:' + $_.BaseName) $_.FullName ($_.BaseName + '.wav')
}
Get-ChildItem -LiteralPath $planDir -Filter 'swap-continuity-*.json' -File -ErrorAction SilentlyContinue | Sort-Object Name | ForEach-Object {
    $null = Invoke-RunnerEvidence ('selfcheck:' + $_.BaseName) $_.FullName ($_.BaseName + '.wav')
}
# M2.5-05b swap-duration pairs: the offline runner follows the replacement's
# duration (extends the render window, or stops when the new end is behind the
# position), so the report's frames/WAV length proves the ABI behaviour natively.
if ((Test-Path -LiteralPath (Join-Path $planDir 'swap-duration-long-from.json')) -and (Test-Path -LiteralPath (Join-Path $planDir 'swap-duration-long-to.json'))) {
    $null = Invoke-RunnerEvidence 'selfcheck:swap-duration-long' (Join-Path $planDir 'swap-duration-long-from.json') 'swap-duration-long.wav' @(
        '--swap', (Join-Path $planDir 'swap-duration-long-to.json'), '--swap-block', '1')
}
if ((Test-Path -LiteralPath (Join-Path $planDir 'swap-duration-short-from.json')) -and (Test-Path -LiteralPath (Join-Path $planDir 'swap-duration-short-to.json'))) {
    $null = Invoke-RunnerEvidence 'selfcheck:swap-duration-short' (Join-Path $planDir 'swap-duration-short-from.json') 'swap-duration-short.wav' @(
        '--swap', (Join-Path $planDir 'swap-duration-short-to.json'), '--swap-block', '1')
}

# The runner must also fail loudly (exit code 2 + an explicit error code) for an
# invalid plan instead of rendering silence. Selfcheck writes one per rejected
# case; the first one is enough for the runner-level evidence.
$invalidPlan = Get-ChildItem -LiteralPath $planDir -Filter 'invalid-*.json' -File -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -First 1
if ($invalidPlan) {
    $raw = & $runner $invalidPlan.FullName (Join-Path $evidenceDir 'invalid-parameter.wav') 2>&1
    $code = $LASTEXITCODE
    $line = Get-ReportLine $raw
    $report = $line | ConvertFrom-Json
    $report | Add-Member -NotePropertyName group -NotePropertyValue ('invalid:' + $invalidPlan.BaseName)
    $report | Add-Member -NotePropertyName exitCode -NotePropertyValue $code
    $null = $runnerEvidence.Add($report)
    $line | Tee-Object -FilePath $runnerLog -Append
    if ($code -ne 2) { throw "invalid plan should exit 2, got $code" }
    if ("$($report.error)" -notmatch '^(INVALID_GRAPH|UNKNOWN_MODULE|INVALID_SCHEMA):') { throw 'invalid plan error is not explicit' }
}

# Plans prepared by the Python Core exporter (plan-hosts), when present.
$corePlanDir = Join-Path $work 'plans'
if (Test-Path -LiteralPath $corePlanDir) {
    Get-ChildItem -LiteralPath $corePlanDir -Filter '*.json' -File | Sort-Object Name | ForEach-Object {
        $wavName = 'core-' + $_.BaseName + '.wav'
        $content = Get-Content -Raw -LiteralPath $_.FullName
        if ($content -notmatch '"schemaVersion"\s*:\s*"anae-native-plan/1"') {
            Write-Host "skip non-plan file: $($_.Name)"
            return
        }
        $argv = @($_.FullName, (Join-Path $evidenceDir $wavName))
        $raw = & $runner @argv 2>&1
        $code = $LASTEXITCODE
        $line = Get-ReportLine $raw
        if ($line -eq '') { throw "runner produced no JSON line for core plan $($_.Name)" }
        $report = $line | ConvertFrom-Json
        $report | Add-Member -NotePropertyName group -NotePropertyValue ("core:" + $_.BaseName)
        $report | Add-Member -NotePropertyName exitCode -NotePropertyValue $code
        $null = $runnerEvidence.Add($report)
        $line | Tee-Object -FilePath $runnerLog -Append
        if ($code -ne 0) { Write-Warning "core plan $($_.Name) failed to render (exit $code)" }
    }
}

# 3) M2.5-05a swap-continuity gate: identical plan must be byte-identical and a
#    gain-only swap must stay within 1 LSB at a non-whole-cycle boundary.
$probePath = Join-Path $repo 'work\m2-5-native-engine\probe-swap-continuity.py'
$probeExit = $null
$probeJson = $null
$probeResultPath = Join-Path $evidenceDir 'tech-leader-swap\results.json'
if (Test-Path -LiteralPath $probePath) {
    $probeRaw = & python -B $probePath 2>&1
    $probeExit = $LASTEXITCODE
    $probeRaw | Tee-Object -FilePath $log -Append
    if (Test-Path -LiteralPath $probeResultPath) {
        $probeJson = Get-Content -Raw -LiteralPath $probeResultPath | ConvertFrom-Json
    }
} else {
    Write-Warning "swap-continuity probe not found at $probePath"
}

# 3b) M2.5-05b independent boundary probe (owned by the review side; run
#     read-only). nativeSwap is this task's acceptance reading: the published
#     frames after activation and the window against a continuous replacement
#     render. bindingRender belongs to M2.5-06a and is recorded as-is.
$boundaryProbePath = Join-Path $repo 'work\m2-5-native-binding\probe-tl-native-boundaries.py'
$boundaryProbeExit = $null
$boundaryProbeJson = $null
if (Test-Path -LiteralPath $boundaryProbePath) {
    $boundaryRaw = & python -B $boundaryProbePath 2>&1
    $boundaryProbeExit = $LASTEXITCODE
    $boundaryRaw | Tee-Object -FilePath $log -Append
    $boundaryText = ($boundaryRaw | ForEach-Object { "$_" }) -join "`n"
    $firstBrace = $boundaryText.IndexOf('{')
    $lastBrace = $boundaryText.LastIndexOf('}')
    if ($firstBrace -ge 0 -and $lastBrace -gt $firstBrace) {
        $boundaryText = $boundaryText.Substring($firstBrace, $lastBrace - $firstBrace + 1)
    } else {
        $boundaryText = ''
    }
    if ($boundaryText -ne '') {
        try { $boundaryProbeJson = $boundaryText | ConvertFrom-Json } catch { $boundaryProbeJson = $null }
    }
    if ($null -eq $boundaryProbeJson) { throw 'boundary probe produced no JSON reading' }
    foreach ($row in $boundaryProbeJson.nativeSwap) {
        if ([int]$row.swapStatus -ne 0) { throw "boundary probe: swap failed (status $($row.swapStatus))" }
        if ([double]$row.reportedFramesAfterActivation -ne [double]$row.toFrames) {
            throw "boundary probe: plan_info reports $($row.reportedFramesAfterActivation) after swapping to $($row.toFrames)"
        }
        if (-not $row.windowMatchesReference) {
            throw "boundary probe: window does not match the replacement reference ($($row.fromFrames) -> $($row.toFrames))"
        }
    }
} else {
    Write-Warning "boundary probe not found at $boundaryProbePath"
}

# 4) Merge everything into the delivery reading.
$result = [ordered]@{
    schemaVersion = 'anae-native-engine-results/1'
    engine = 'native'
    task = 'M2.5-05b'
    generatedAt = (Get-Date -Format o)
    host = [System.Environment]::MachineName
    os = [System.Environment]::OSVersion.VersionString
    build = $buildJson
    selfcheck = [ordered]@{
        passed = $selfcheckJson.passed
        failures = $selfcheckJson.failures
        exitCode = $selfcheckExit
        checks = $selfcheckChecks
    }
    moduleCoverage = $selfcheckJson.moduleCoverage
    swapContinuity = $selfcheckChecks.swapContinuity
    swapDuration = $selfcheckChecks.swapDuration
    swapProbe = [ordered]@{
        script = 'work/m2-5-native-engine/probe-swap-continuity.py'
        exitCode = $probeExit
        results = $probeJson
    }
    independentBoundaryProbe = [ordered]@{
        script = 'work/m2-5-native-binding/probe-tl-native-boundaries.py'
        exitCode = $boundaryProbeExit
        nativeSwap = if ($boundaryProbeJson) { $boundaryProbeJson.nativeSwap } else { $null }
        bindingRender = if ($boundaryProbeJson) { $boundaryProbeJson.bindingRender } else { $null }
        note = 'M2.5-05b owns nativeSwap (reported frames after activation + window vs the replacement reference); bindingRender is the M2.5-06a boundary probe and is recorded as-is.'
    }
    webAudioComparison = [ordered]@{
        nativeVsReference = (Get-ComparisonSnapshot 'results-compare.json')
        wasmWorkletVsReference = (Get-ComparisonSnapshot 'results-compare-worklet.json')
    }
    runner = $runnerEvidence
    notes = @(
        '28 registered module versions: every one loads and renders; the matrix in moduleCoverage distinguishes loadable, audible and Web-Audio-compared entries.',
        'Render path measured with zero heap allocations (checks.*.renderAllocations and performance.runs[].renderAllocations).',
        'The engine applies the same 8 ms render-window fade as the Web Audio renderer scheduleSignal().',
        'WASM build disables block timing (ANE_ENGINE_NO_TIMING); the AudioWorklet host measures wall time.',
        'anae-native.dll exports the five contract functions plus the additive diagnostics for the M2.5-06 Python ctypes binding.',
        'Plan swaps take over node state (oscillator/LFO phase, noise PRNG, biquad history, delay lines, sample transport, gate events); an identical plan is byte-identical to an uninterrupted render and a gain-only change stays within 1 LSB.',
        'M2.5-05b: a successful swap publishes the replacement frames immediately (ane_engine_plan_info visible point is the swap return); the 8 ms fade-in / tail fade and the past-the-end silence are derived per sample from the engine-global playback position and the published frames.',
        'M2.5-05b: build/build.json records the THIRD_PARTY_NOTICES.md copy (size + sha256) under thirdPartyNotices; the file is copied next to the five binaries.',
        'Web Audio parity readings are produced by work/m2-5-native-engine/compare-wav.py and recorded in results-compare.json (owned by the plan/host side); README.md section 7 keeps the engine-side snapshot.'
    )
}
$resultsPath = Join-Path $work $ResultsFile
$result | ConvertTo-Json -Depth 16 | Set-Content -LiteralPath $resultsPath -Encoding utf8

"--- summary ---"
"selfcheck exit=$selfcheckExit passed=$($selfcheckJson.passed) failures=$($selfcheckJson.failures)"
foreach ($artifact in $buildJson.artifacts) {
    "{0}  {1}  {2}" -f $artifact.sha256, $artifact.bytes, $artifact.name
}
"runner evidence entries: $($runnerEvidence.Count)"
"swap probe exit=$probeExit"
"swap duration passed=$($selfcheckChecks.swapDuration.passed)"
if ($boundaryProbeJson) {
    "boundary probe exit=$boundaryProbeExit nativeSwap rows=$(@($boundaryProbeJson.nativeSwap).Count)"
}
"notices present=$($buildJson.thirdPartyNotices.present) sha256=$($buildJson.thirdPartyNotices.sha256)"
if (-not $buildJson.thirdPartyNotices.present) { Write-Warning 'THIRD_PARTY_NOTICES.md was not present; build.json records the skipped copy' }
"results: $resultsPath"
if ($selfcheckExit -ne 0) { exit 1 }
if ($probeExit -ne $null -and $probeExit -ne 0) { exit 1 }
exit 0
