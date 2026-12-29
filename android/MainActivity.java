package com.jizhang.app;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.graphics.Color;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;

public class MainActivity extends Activity {
    private WebView webView;
    private FrameLayout root;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingSaveName;
    private String pendingSaveData;
    private PermissionRequest pendingAudioRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#F6F6F6"));
        setContentView(root);
        setStatusBarColor("#F6F6F6", true);

        webView = new WebView(this);
        webView.setLayoutParams(new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(Color.parseColor("#F6F6F6"));
        root.addView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // 页面只加载本地资产；允许本地资产页跨域 fetch 内置 STT（阿里云 NLS）与可选 AI HTTPS 接口（避免 WebView CORS 限制）
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        // 跟随系统字体大小（限制在 85%–200%，避免极端值把布局撑坏）
        int fontZoom = Math.round(getResources().getConfiguration().fontScale * 100);
        s.setTextZoom(Math.max(85, Math.min(200, fontZoom)));

        webView.setWebViewClient(new WebViewClient() {
            private boolean retried = false;

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // 白屏自检：页面加载完成后若 JS 未就绪，自动重载一次
                view.postDelayed(() -> {
                    if (retried || webView == null) return;
                    view.evaluateJavascript("window.__APP_READY === true ? '1' : '0'", value -> {
                        if (value != null && value.contains("0") && !retried) {
                            retried = true;
                            view.reload();
                        }
                    });
                }, 1500);
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                // 仅允许音频采集（外接 STT 录音）；页面必须先通过原生桥或此处触发系统 RECORD_AUDIO 授权
                runOnUiThread(() -> {
                    try {
                        String[] resources = request.getResources();
                        boolean wantsAudio = false;
                        if (resources != null) {
                            for (String r : resources) {
                                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r)) wantsAudio = true;
                            }
                        }
                        if (!wantsAudio) { request.deny(); return; }
                        if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                            request.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                        } else {
                            if (pendingAudioRequest != null) {
                                try { pendingAudioRequest.deny(); } catch (Exception ignored) { }
                            }
                            pendingAudioRequest = request;
                            requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, 3003);
                        }
                    } catch (Exception e) {
                        try { request.deny(); } catch (Exception ignored) { }
                    }
                });
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                boolean pickImage = false;
                if (params.getAcceptTypes() != null) {
                    for (String type : params.getAcceptTypes()) {
                        if (type != null && type.toLowerCase().startsWith("image/")) pickImage = true;
                    }
                }
                Intent intent;
                String title;
                if (pickImage) {
                    title = "选择相册图片";
                    if (Build.VERSION.SDK_INT >= 33) {
                        // Android 13+ 系统照片选择器，无需相册权限
                        intent = new Intent(MediaStore.ACTION_PICK_IMAGES);
                        intent.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 3);
                    } else {
                        // 旧系统直接调相册应用，而不是文档管理器
                        intent = new Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
                        intent.setType("image/*");
                        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                } else {
                    title = "选择备份文件";
                    intent = new Intent(Intent.ACTION_GET_CONTENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                }
                try {
                    startActivityForResult(Intent.createChooser(intent, title), 1001);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        webView.addJavascriptInterface(new JsBridge(), "Android");
        webView.loadUrl("file:///android_asset/index.html");
    }

    private void setStatusBarColor(String color, boolean light) {
        try {
            getWindow().setStatusBarColor(Color.parseColor(color));
            View decor = getWindow().getDecorView();
            int flags = decor.getSystemUiVisibility();
            if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            decor.setSystemUiVisibility(flags);
            if (root != null) root.setBackgroundColor(Color.parseColor(color));
        } catch (Exception ignored) { }
    }

    private String doVibrate(long ms, int amplitude) {
        try {
            android.os.Vibrator v;
            if (Build.VERSION.SDK_INT >= 31) {
                android.os.VibratorManager vm = (android.os.VibratorManager) getSystemService(VIBRATOR_MANAGER_SERVICE);
                v = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
            }
            if (v == null) return "无振动服务";
            if (!v.hasVibrator()) return "无振动马达";
            if (checkSelfPermission(android.Manifest.permission.VIBRATE) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                return "系统未授予振动权限";
            }
            long duration = Math.max(10, Math.min(ms, 2000));
            int strength = Math.max(1, Math.min(amplitude, 255));
            boolean adjustable = v.hasAmplitudeControl();
            // 所有翻页都使用同一种 one-shot，避免不同效果切换导致忽强忽弱
            android.os.VibrationEffect effect = android.os.VibrationEffect.createOneShot(duration,
                    adjustable ? strength : android.os.VibrationEffect.DEFAULT_AMPLITUDE);
            String channel;
            if (Build.VERSION.SDK_INT >= 33) {
                // 统一走 ALARM，避免部分 ROM 将 TOUCH 触感单独降级或屏蔽
                android.os.VibrationAttributes attrs = new android.os.VibrationAttributes.Builder()
                        .setUsage(android.os.VibrationAttributes.USAGE_ALARM).build();
                v.vibrate(effect, attrs);
                channel = "ALARM";
            } else {
                android.media.AudioAttributes aa = new android.media.AudioAttributes.Builder()
                        .setUsage(android.media.AudioAttributes.USAGE_ALARM).build();
                v.vibrate(effect, aa);
                channel = "ALARM";
            }
            return "系统已接受 · " + channel + " · " + (adjustable ? "振幅" + strength : "振幅由系统固定") + " · " + duration + "ms";
        } catch (Exception e) {
            return "原生异常: " + e.getClass().getSimpleName() + ": " + e.getMessage();
        }
    }

    class JsBridge {
        @JavascriptInterface
        public void setStatusBar(final String color, final boolean light) {
            runOnUiThread(() -> setStatusBarColor(color, light));
        }

        @JavascriptInterface
        public void copyText(final String text) {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                if (cm != null) cm.setPrimaryClip(android.content.ClipData.newPlainText("text", text));
            } catch (Exception ignored) { }
        }

        @JavascriptInterface
        public String vibrate(final long ms, final int amplitude) {
            // 单一路径、同一种振动效果，保证每次翻页强度一致
            return doVibrate(ms, amplitude);
        }

        @JavascriptInterface
        public String vibrateInfo() {
            try {
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(VIBRATOR_SERVICE);
                return v == null ? "no-service" : (v.hasVibrator() ? "ok" : "no-motor");
            } catch (Exception e) { return "error:" + e.getMessage(); }
        }

        @JavascriptInterface
        public boolean hasRecordAudioPermission() {
            return checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public void requestRecordAudioPermission() {
            runOnUiThread(() -> {
                if (checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    notifySttPermission(true);
                    return;
                }
                requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, 3003);
            });
        }

        @JavascriptInterface
        public String saveFile(String name, String base64) {
            try {
                if (name == null || name.trim().isEmpty()) return "保存失败：文件名无效";
                name = new File(name).getName();
                if (Build.VERSION.SDK_INT >= 29) return writeModernDownload(name, base64);
                if (checkSelfPermission(android.Manifest.permission.WRITE_EXTERNAL_STORAGE) == android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    return writeLegacyDownload(name, base64);
                }
                // Android 8/9 写公共下载目录需要运行时权限：先记下内容，授权回调里再写
                pendingSaveName = name;
                pendingSaveData = base64;
                requestPermissions(new String[]{android.Manifest.permission.WRITE_EXTERNAL_STORAGE}, 2002);
                return "需要存储权限，授权后会自动保存到系统「下载」目录…";
            } catch (Exception e) {
                return "保存失败：" + e.getMessage();
            }
        }
    }

    // Android 10+：MediaStore.Downloads 分区存储，无需权限
    private String writeModernDownload(String name, String base64) throws Exception {
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name);
        values.put(MediaStore.Downloads.MIME_TYPE, name.endsWith(".csv") ? "text/csv" : "application/json");
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (uri == null) return "保存失败";
        try (OutputStream os = getContentResolver().openOutputStream(uri)) {
            if (os == null) return "保存失败";
            os.write(data);
        }
        return "已保存到系统「下载」目录：" + name;
    }

    // Android 8/9：直接写公共 Downloads 文件（需 WRITE_EXTERNAL_STORAGE，manifest 限 maxSdkVersion=28）
    private String writeLegacyDownload(String name, String base64) {
        try {
            byte[] data = Base64.decode(base64, Base64.DEFAULT);
            File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
            if (!dir.exists() && !dir.mkdirs()) return "保存失败：无法创建下载目录";
            File out = new File(dir, name);
            try (FileOutputStream os = new FileOutputStream(out)) {
                os.write(data);
            }
            return "已保存到系统「下载」目录：" + out.getAbsolutePath();
        } catch (Exception e) {
            return "保存失败：" + e.getMessage();
        }
    }

    private void notifySttPermission(final boolean granted) {
        runOnUiThread(() -> {
            if (webView != null) {
                webView.evaluateJavascript("window.__onSttPermission && window.__onSttPermission(" + (granted ? "true" : "false") + ")", null);
            }
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 3003) {
            boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED;
            if (pendingAudioRequest != null) {
                try {
                    if (granted) pendingAudioRequest.grant(new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE});
                    else pendingAudioRequest.deny();
                } catch (Exception ignored) { }
                pendingAudioRequest = null;
            }
            notifySttPermission(granted);
            return;
        }
        if (requestCode != 2002 || pendingSaveData == null) return;
        String name = pendingSaveName, data = pendingSaveData;
        pendingSaveName = null;
        pendingSaveData = null;
        String msg;
        if (grantResults != null && grantResults.length > 0 && grantResults[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) {
            msg = writeLegacyDownload(name, data);
        } else {
            msg = "未授予存储权限，无法保存到系统「下载」目录";
        }
        Toast.makeText(this, msg, Toast.LENGTH_LONG).show();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == 1001 && fileCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    android.content.ClipData clips = data.getClipData();
                    int count = Math.min(3, clips.getItemCount());
                    result = new Uri[count];
                    for (int i = 0; i < count; i++) result[i] = clips.getItemAt(i).getUri();
                } else if (data.getData() != null) {
                    result = new Uri[]{data.getData()};
                }
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null) {
            webView.evaluateJavascript("window.handleBack ? window.handleBack() : 'exit'", value -> {
                if (value != null && value.contains("exit")) {
                    MainActivity.super.onBackPressed();
                }
            });
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            // 恢复 WebView 计时器与页面动画；页面钩子在计时器恢复后再调用
            webView.resumeTimers();
            webView.onResume();
            webView.evaluateJavascript("window.__appResume && window.__appResume()", null);
        }
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            // 退到后台/切走时先通知页面暂停动画，再暂停 WebView 渲染与 JS 计时器
            webView.evaluateJavascript("window.__appPause && window.__appPause()", null);
            webView.onPause();
            webView.pauseTimers();
        }
        super.onPause();
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        // 只清 WebView 内存缓存，不动 localStorage / IndexedDB / 用户数据
        if (webView != null && level >= android.content.ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            webView.clearCache(false);
        }
    }

    @Override
    protected void onDestroy() {
        if (pendingAudioRequest != null) {
            try { pendingAudioRequest.deny(); } catch (Exception ignored) { }
            pendingAudioRequest = null;
        }
        if (webView != null) {
            if (root != null) root.removeView(webView);
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
