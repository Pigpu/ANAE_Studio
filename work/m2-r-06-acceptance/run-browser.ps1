$outDir = New-Item -ItemType Directory -Force .tl-browser
$failed = @()
function Run-Check($name, $script, $arg, $expected) {
  $log = Join-Path $outDir.FullName "$name.log"
  if ($arg -eq '') { node $script *> $log } else { node $script $arg *> $log }
  $exit = $LASTEXITCODE
  Write-Output "$name exit $exit (expected $expected)"
  if ($exit -ne $expected) {
    Get-Content $log -Tail 7
    $script:failed += $name
  }
}
Run-Check 'canvas' 'work/batch3-20261206/tools/probe-m2r10-canvas.mjs' '' 0
Run-Check 'compat-build' 'work/batch3-20261206/tools/m2r14a-compat.mts' '' 0
Run-Check 'sdk-consumer' 'examples/subgraph-sdk/build.ts' '' 0
Run-Check 'sdk-evidence' 'work/batch3-20261206/tools/build-m2r14-evidence.mts' '' 0
Run-Check 'render-14' 'work/m2-r-07-09/tools/render.mjs' 'work/batch3-20261206/evidence/m2r14/render-input.json' 0
Run-Check 'analysis-14' 'work/batch3-20261206/tools/analyze-m2r14.mts' '' 0
Run-Check 'render-14a' 'work/m2-r-07-09/tools/render.mjs' 'work/batch3-20261206/evidence/m2r14/compat/render-input.json' 0
Run-Check 'analysis-14a' 'work/batch3-20261206/tools/analyze-m2r14a.mts' '' 0
Run-Check 'render-10' 'work/m2-r-07-09/tools/render.mjs' 'work/batch3-20261206/evidence/m2r10/render-input.json' 0
Run-Check 'legacy-reader' 'work/batch2-20261206/tools/legacy-reader-m2r13.mjs' '' 0
Run-Check '14b-probe' 'work/batch3-20261206/tools/probe-m2r14b.mjs' '' 0
Run-Check '14c-compat' 'work/batch3-20261206/tools/m2r14c-preserve.mts' '' 0
Run-Check 'render-14c' 'work/m2-r-07-09/tools/render.mjs' 'work/batch3-20261206/evidence/m2r14c/render-input.json' 0
Run-Check 'analysis-14c' 'work/batch3-20261206/tools/analyze-m2r14c.mts' '' 0
Run-Check '10a-layout' 'work/batch3-20261206/tools/tl-probe-m2r10-layout.mjs' '' 0
Run-Check '10a-versions' 'work/batch3-20261206/tools/probe-m2r10a-layout.mjs' '' 0
Run-Check '10a-compat' 'work/batch3-20261206/tools/m2r10a-definition-layouts.mts' '' 0
Run-Check 'build-first-07' 'work/m2-r-07-09/tools/build-07-cases.mts' '' 0
Run-Check 'render-first-07' 'work/m2-r-07-09/tools/render.mjs' 'work/m2-r-07-09/inputs/m2r07-render.json' 1
Run-Check 'analysis-first-07' 'work/m2-r-07-09/tools/analyze-07.mts' '' 0
Run-Check 'build-first-08' 'work/m2-r-07-09/tools/build-08-cases.mts' '' 0
Run-Check 'render-first-08' 'work/m2-r-07-09/tools/render.mjs' 'work/m2-r-07-09/inputs/m2r08-render.json' 1
Run-Check 'analysis-first-08' 'work/m2-r-07-09/tools/analyze-08.mts' '' 0
Run-Check 'build-m1-06' 'work/batch2-20261206/tools/build-m1-06-cases.mts' '' 0
Run-Check 'render-m1-06' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m1-06/render-input.json' 0
Run-Check 'analysis-m1-06' 'work/batch2-20261206/tools/analyze-m1-06.mts' '' 0
Run-Check 'build-m2r11' 'work/batch2-20261206/tools/build-m2r11-cases.mts' '' 0
Run-Check 'render-m2r11' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r11/render-input.json' 0
Run-Check 'analysis-m2r11' 'work/batch2-20261206/tools/analyze-m2r11.mts' '' 0
Run-Check 'build-m2r12' 'work/batch2-20261206/tools/build-m2r12-cases.mts' '' 0
Run-Check 'render-m2r12' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r12/render-input.json' 0
Run-Check 'analysis-m2r12' 'work/batch2-20261206/tools/analyze-m2r12.mts' '' 0
Run-Check 'build-m2r13' 'work/batch2-20261206/tools/build-m2r13-cases.mts' '' 0
Run-Check 'render-m2r13' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13/render-input.json' 0
Run-Check 'render-m2r13-render-input-run2' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13/render-input-run2.json' 0
Run-Check 'analysis-m2r13' 'work/batch2-20261206/tools/analyze-m2r13.mts' '' 0
Run-Check 'build-m2r13b' 'work/batch2-20261206/tools/build-m2r13b-cases.mts' '' 0
Run-Check 'render-m2r13b' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13b/render-input.json' 0
Run-Check 'render-m2r13b-render-input-run2' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13b/render-input-run2.json' 0
Run-Check 'analysis-m2r13b' 'work/batch2-20261206/tools/analyze-m2r13b.mts' '' 0
Run-Check 'build-m2r13c' 'work/batch2-20261206/tools/build-m2r13c-cases.mts' '' 0
Run-Check 'render-m2r13c' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13c/render-input.json' 0
Run-Check 'render-m2r13c-render-input-stereo' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13c/render-input-stereo.json' 0
Run-Check 'analysis-m2r13c' 'work/batch2-20261206/tools/analyze-m2r13c.mts' '' 0
Run-Check 'build-m2r13d' 'work/batch2-20261206/tools/build-m2r13d-cases.mts' '' 0
Run-Check 'render-m2r13d' 'work/m2-r-07-09/tools/render.mjs' 'work/batch2-20261206/evidence/m2r13d/render-input.json' 0
Run-Check 'analysis-m2r13d' 'work/batch2-20261206/tools/analyze-m2r13d.mts' '' 0
Run-Check 'probe-m1-06-events.mts' 'work/batch2-20261206/tools/probe-m1-06-events.mts' '' 0
Run-Check 'tl-probe-depth-order.mjs' 'work/batch2-20261206/tools/tl-probe-depth-order.mjs' '' 0
Run-Check 'probe-m2r12a-depth.mjs' 'work/batch2-20261206/tools/probe-m2r12a-depth.mjs' '' 0
Run-Check 'roundtrip-m2r13.mts' 'work/batch2-20261206/tools/roundtrip-m2r13.mts' '' 0
Run-Check 'probe-m2r13.mts' 'work/batch2-20261206/tools/probe-m2r13.mts' '' 0
Run-Check 'probe-m2r13b.mts' 'work/batch2-20261206/tools/probe-m2r13b.mts' '' 0
Run-Check 'probe-m2r13c-session.mjs' 'work/batch2-20261206/tools/probe-m2r13c-session.mjs' '' 0
Run-Check 'probe-m2r13d-session.mjs' 'work/batch2-20261206/tools/probe-m2r13d-session.mjs' '' 0
Run-Check 'tl-probe-embedded-alias.mjs' 'work/batch2-20261206/tools/tl-probe-embedded-alias.mjs' '' 0
Run-Check 'tl-probe-alias-overlap.mjs' 'work/batch2-20261206/tools/tl-probe-alias-overlap.mjs' '' 0
Run-Check 'probe-m2r13e.mjs' 'work/batch2-20261206/tools/probe-m2r13e.mjs' '' 0
if ($failed.Count -gt 0) { Write-Output "Failed: $failed"; exit 1 }
