# ANAE M2-R-06 正式验收证据

验收基线为 `26e61be8834be46704d2d88c702a81e20d2d9e99`。由仓库根目录复跑以下命令。第三批脚本的历史兼容、阶段回归和预期拒绝解释详见交付包 §4、§9。 [正式验收](../../docs/development/m2-r-06-final-acceptance.md) · [第三批交付包](../batch3-20261206/README.md)

```powershell
npm test
python -m unittest discover -s tests/contracts -p 'test_*.py'
node node_modules/typescript/bin/tsc --noEmit --project packages/contracts/tsconfig.json
npm run build:editor
node work/m2-r-09/scripts/enumerate-registry.mjs
node work/m2-r-09/scripts/check-measured-cases.mjs
pwsh -NoProfile -File work/m2-r-06-acceptance/run-browser.ps1
node work/m2-r-06-acceptance/realtime.mjs
node work/m2-r-06-acceptance/dsp-baselines.mjs
```

14d、14e 用第三批交付包中的 `tl-probe-repair-cross-entry.mjs`、`tl-probe-studio-legacy-save.mjs` 和 `tl-probe-studio-legacy-save-edited.mjs` 复跑。旧读者、下载文件和 WAV 由脚本生成。仓库保留正式读数，浏览器配置、运行日志和下载文件留在本机。
