# 安卓离线打包脚本：无需 Gradle，直接 aapt2 + javac + d8 + zipalign + apksigner
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$tools = Join-Path $root 'tools'
$env:JAVA_HOME = Join-Path $tools 'jdk\jdk-21.0.13.1+2'
$env:PATH = "$env:JAVA_HOME\bin;$env:PATH"
$bt = Join-Path $tools 'sdk\build-tools\35.0.0'
$androidJar = Join-Path $tools 'sdk\platforms\android-34\android.jar'
$androidDir = Join-Path $root 'android'
$build = Join-Path $androidDir 'build'
if (Test-Path -LiteralPath $build) { Remove-Item -LiteralPath $build -Recurse -Force } # 清掉旧 class/dex，避免残留文件被打包
New-Item -ItemType Directory -Path $build -Force | Out-Null

# 0.1 先从模块拼接出 app.js（以后只改 app\src\ 里的模块）
& node (Join-Path $tools 'bundle.js')
if ($LASTEXITCODE) { throw 'bundle failed' }
& node --check (Join-Path $root 'app\app.js')
if ($LASTEXITCODE) { throw 'app.js syntax check failed' }

# 0. 准备候选版本号（先不写 version.json；全部打包/签名/校验成功后才提交，失败不占版本号）
$vfile = Join-Path $androidDir 'version.json'
$v = if (Test-Path $vfile) { Get-Content $vfile -Raw -Encoding UTF8 | ConvertFrom-Json } else { [pscustomobject]@{ code = 1; name = '1.1' } }
$mf = Get-Content "$androidDir\AndroidManifest.xml" -Raw -Encoding UTF8
$versionJs = Join-Path $root 'app\version.js'
$oldVersionJs = if (Test-Path $versionJs) { Get-Content $versionJs -Raw -Encoding UTF8 } else { '' }
$oldManifest = $mf
$newCode = [int]$v.code + 1
# v1.38 后切换到 2.x：版本名为 2.0、2.1…；versionCode 继续递增保持 Android 升级顺序
$newName = '2.' + ([int]$newCode - 38)
trap {
  # 构建失败：恢复 version.js 与 Manifest，version.json 保持旧值
  try { Set-Content $versionJs $oldVersionJs -NoNewline -Encoding UTF8; Set-Content "$androidDir\AndroidManifest.xml" $oldManifest -NoNewline -Encoding UTF8 } catch { }
  [Console]::Error.WriteLine('BUILD FAILED: ' + $_.Exception.Message)
  exit 1
}
$mf = $mf -replace 'android:versionCode="[^"]*"', ('android:versionCode="' + $newCode + '"')
$mf = $mf -replace 'android:versionName="[^"]*"', ('android:versionName="' + $newName + '"')
Set-Content "$androidDir\AndroidManifest.xml" $mf -NoNewline -Encoding UTF8
Set-Content $versionJs ("window.APP_VERSION='v" + $newName + " (" + $newCode + ")';") -NoNewline -Encoding UTF8
Write-Output ("候选版本: v" + $newName + " (" + $newCode + ")")

# 1. 资源与资产（图标源在 android/icon-res，构建时整体复制到生成的 res）
$res = Join-Path $androidDir 'res'
if (Test-Path -LiteralPath $res) { Remove-Item -LiteralPath $res -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $androidDir 'icon-res') -Destination $res -Recurse -Force
$assets = Join-Path $androidDir 'assets'
if (Test-Path $assets) { Remove-Item $assets -Recurse -Force }
Copy-Item (Join-Path $root 'app') $assets -Recurse
# 源码模块不进安装包，只保留拼接后的 app.js
if (Test-Path "$assets\src") { Remove-Item "$assets\src" -Recurse -Force }

# 2. aapt2 编译资源
& "$bt\aapt2.exe" compile --dir $res -o "$build\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 compile failed' }

# 3. 链接生成基础 APK（含 assets）
& "$bt\aapt2.exe" link -o "$build\base.apk" -I $androidJar `
  --manifest "$androidDir\AndroidManifest.xml" `
  -A ($assets -replace '\\','/') --auto-add-overlay "$build\res.zip"
if ($LASTEXITCODE) { throw 'aapt2 link failed' }

# 3.1 修正 assets 条目名：Windows 下 aapt2 会把子目录写成反斜杠，WebView 只认正斜杠
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open("$build\base.apk", 'Update')
$bad = @($zip.Entries | Where-Object { $_.FullName.Contains('\') })
foreach ($e in $bad) {
  $ne = $zip.CreateEntry(($e.FullName -replace '\\','/'))
  $ns = $ne.Open(); $os = $e.Open(); $os.CopyTo($ns); $ns.Dispose(); $os.Dispose(); $e.Delete()
}
$zip.Dispose()
if ($bad.Count) { Write-Output ("修正 assets 路径条目: " + $bad.Count) }

# 4. 编译 Java 壳
New-Item -ItemType Directory -Path "$build\classes" -Force | Out-Null
# PS5.1 下原生命令写 stderr 会触发 NativeCommandError，临时放宽并屏蔽选项警告
$prevEap = $ErrorActionPreference
$ErrorActionPreference = 'Continue'
& "$env:JAVA_HOME\bin\javac.exe" -encoding UTF-8 -Xlint:-options -source 1.8 -target 1.8 `
  -classpath $androidJar -d "$build\classes" "$androidDir\MainActivity.java" 2>$null
$javacExit = $LASTEXITCODE
$ErrorActionPreference = $prevEap
if ($javacExit) { throw 'javac failed' }

# 5. 转 dex（输出目录需先存在；显式列出全部 class 文件，含内部类）
New-Item -ItemType Directory -Path "$build\dex" -Force | Out-Null
$classFiles = Get-ChildItem "$build\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& "$bt\d8.bat" --lib $androidJar --output "$build\dex" $classFiles
if ($LASTEXITCODE) { throw 'd8 failed' }

# 6. dex 加入 APK
Push-Location "$build\dex"
& "$bt\aapt.exe" add "$build\base.apk" classes.dex
Pop-Location
if ($LASTEXITCODE) { throw 'aapt add failed' }

# 7. 对齐
& "$bt\zipalign.exe" -f 4 "$build\base.apk" "$build\aligned.apk"
if ($LASTEXITCODE) { throw 'zipalign failed' }

# 8. 签名（本地调试证书，仅自己用）
$ks = Join-Path $androidDir 'debug.keystore'
if (-not (Test-Path $ks)) {
  & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v -keystore $ks -alias androiddebugkey `
    -keyalg RSA -keysize 2048 -validity 10000 -storepass android -keypass android `
    -dname "CN=Android Debug,O=Android,C=US" 2>$null
}
$out = Join-Path $root '记账.apk'
& "$bt\apksigner.bat" sign --ks $ks --ks-pass pass:android --key-pass pass:android --out $out "$build\aligned.apk"
if ($LASTEXITCODE) { throw 'apksigner failed' }
& "$bt\apksigner.bat" verify --print-certs $out | Select-Object -First 3
""
$v.code = $newCode
$v.name = $newName
$v | ConvertTo-Json | Set-Content $vfile -Encoding UTF8
Write-Output ("版本已提交: v" + $v.name + " (" + $v.code + ")")
"BUILD OK: $out  ({0:N2} MB)" -f ((Get-Item $out).Length / 1MB)
