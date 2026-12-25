import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

/**
 * Configures the generated Capacitor Android project for Android TV & Google TV:
 * - Generates crisp PNG launcher icons and 320x180 Leanback TV banner (pure Node.js)
 * - Adds cleartext LAN HTTP network_security_config.xml for local Jellyfin servers
 * - Patches AndroidManifest.xml with LEANBACK_LAUNCHER, non-required touchscreen, banner
 * - Patches MainActivity.java for uninterrupted video autoplay, keep-screen-on, dark WebView
 */

const androidRoot = path.resolve(process.cwd(), 'android');
const appMain = path.join(androidRoot, 'app', 'src', 'main');
const resDir = path.join(appMain, 'res');

if (!fs.existsSync(appMain)) {
  console.error('Cartella android/ non trovata. Esegui prima: npx cap add android');
  process.exit(1);
}

// ---------- Pure Node.js PNG encoder ----------
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, raw) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, radius) {
  if (x < rx || x >= rx + rw || y < ry || y >= ry + rh) return false;
  const cx = Math.max(rx + radius, Math.min(rx + rw - radius, x));
  const cy = Math.max(ry + radius, Math.min(ry + rh - radius, y));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (denom === 0) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function renderSquareIcon(size, round = false) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const pad = Math.round(size * 0.05);
  const rad = round ? Math.floor(size / 2) : Math.round(size * 0.21);
  const cx = size / 2;
  const cy = size / 2;
  const circleR = size * 0.29;

  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const idx = y * (size * 4 + 1) + 1 + x * 4;
      const inShape = round
        ? (x - cx) * (x - cx) + (y - cy) * (y - cy) <= (size / 2 - pad) ** 2
        : insideRoundedRect(x, y, pad, pad, size - pad * 2, size - pad * 2, rad);

      if (!inShape) continue;

      const grad = y / size;
      let r = Math.round(11 + grad * 9);
      let g = Math.round(12 + grad * 11);
      let b = Math.round(17 + grad * 18);

      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= circleR) {
        const t = dist / circleR;
        r = Math.round(37 - t * 8);
        g = Math.round(99 - t * 18);
        b = Math.round(235 - t * 20);
      }

      if (
        pointInTriangle(
          x,
          y,
          cx - size * 0.08,
          cy - size * 0.15,
          cx - size * 0.08,
          cy + size * 0.15,
          cx + size * 0.17,
          cy
        )
      ) {
        r = 248;
        g = 250;
        b = 252;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  return encodePng(size, size, raw);
}

// 320x180 Android TV Leanback Banner (obsidian slate + cobalt play emblem + filmstrip bars)
function renderTvBanner(width = 320, height = 180) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  const cx = 104;
  const cy = height / 2;
  const circleR = 42;

  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * (width * 4 + 1) + 1 + x * 4;
      const gx = x / width;
      const gy = y / height;

      let r = Math.round(9 + gy * 8 + (1 - gx) * 6);
      let g = Math.round(9 + gy * 10 + (1 - gx) * 10);
      let b = Math.round(12 + gy * 14 + (1 - gx) * 26);

      // Subtle cobalt radial glow behind play circle
      const glowDist = Math.hypot(x - cx, y - cy);
      if (glowDist < 120) {
        const intensity = Math.pow(1 - glowDist / 120, 2) * 0.32;
        r = Math.min(255, Math.round(r + 37 * intensity));
        g = Math.min(255, Math.round(g + 99 * intensity));
        b = Math.min(255, Math.round(b + 235 * intensity));
      }

      // Cobalt play medallion
      if (glowDist <= circleR) {
        const t = glowDist / circleR;
        r = Math.round(37 - t * 8);
        g = Math.round(99 - t * 18);
        b = Math.round(235 - t * 20);
      }

      // Crisp white play triangle
      if (
        pointInTriangle(x, y, cx - 12, cy - 20, cx - 12, cy + 20, cx + 22, cy)
      ) {
        r = 248;
        g = 250;
        b = 252;
      }

      // Right-side stylized horizontal flow bars (symbolizing continuous photo + video stream)
      const inBar1 = insideRoundedRect(x, y, 166, 62, 102, 14, 7);
      const inBar2 = insideRoundedRect(x, y, 166, 86, 78, 10, 5);
      const inBar3 = insideRoundedRect(x, y, 166, 106, 54, 10, 5);
      if (inBar1) {
        r = 244;
        g = 244;
        b = 248;
      } else if (inBar2) {
        r = 59;
        g = 130;
        b = 246;
      } else if (inBar3) {
        r = 113;
        g = 113;
        b = 122;
      }

      // Bottom hairline accent
      if (y >= height - 4) {
        r = 37;
        g = 99;
        b = 235;
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }
  return encodePng(width, height, raw);
}

// 1. Write Android TV Banner & Launcher Icons
const bannerPng = renderTvBanner(320, 180);
for (const dirName of ['drawable', 'drawable-xhdpi']) {
  const dir = path.join(resDir, dirName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'tv_banner.png'), bannerPng);
}

const mipmaps = [
  ['mipmap-mdpi', 48],
  ['mipmap-hdpi', 72],
  ['mipmap-xhdpi', 96],
  ['mipmap-xxhdpi', 144],
  ['mipmap-xxxhdpi', 192],
];

for (const [folder, size] of mipmaps) {
  const dir = path.join(resDir, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'ic_launcher.png'), renderSquareIcon(size, false));
  fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), renderSquareIcon(size, true));
  fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), renderSquareIcon(size, false));
}

// 2. Write Network Security Config (allows local LAN HTTP Jellyfin servers)
const xmlDir = path.join(resDir, 'xml');
fs.mkdirSync(xmlDir, { recursive: true });
fs.writeFileSync(
  path.join(xmlDir, 'network_security_config.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="true">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="user" />
    </trust-anchors>
  </base-config>
</network-security-config>
`,
  'utf8'
);

// 3. Patch AndroidManifest.xml for Android TV Leanback + Cleartext LAN HTTP
const manifestPath = path.join(appMain, 'AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');

if (!manifest.includes('android.software.leanback')) {
  manifest = manifest.replace(
    /<application\b/,
    `    <uses-feature android:name="android.software.leanback" android:required="false" />
    <uses-feature android:name="android.hardware.touchscreen" android:required="false" />

    <application`
  );
}

if (!manifest.includes('android:usesCleartextTraffic')) {
  manifest = manifest.replace(
    /<application\b/,
    `<application
        android:usesCleartextTraffic="true"
        android:networkSecurityConfig="@xml/network_security_config"
        android:banner="@drawable/tv_banner"`
  );
} else if (!manifest.includes('android:banner')) {
  manifest = manifest.replace(
    /<application\b/,
    `<application
        android:banner="@drawable/tv_banner"`
  );
}

if (!manifest.includes('android.intent.category.LEANBACK_LAUNCHER')) {
  manifest = manifest.replace(
    /<category android:name="android\.intent\.category\.LAUNCHER"\s*\/>/,
    `<category android:name="android.intent.category.LAUNCHER" />
                <category android:name="android.intent.category.LEANBACK_LAUNCHER" />`
  );
}

fs.writeFileSync(manifestPath, manifest, 'utf8');

// 4. Patch MainActivity.java for uninterrupted video autoplay, dark background, keep screen on,
// and native safe-area insets on Android smartphones (leaving Android TV 100% untouched)
const mainActivityPath = path.join(
  appMain,
  'java',
  'com',
  'jellyflow',
  'tv',
  'MainActivity.java'
);

if (fs.existsSync(mainActivityPath)) {
  const mainActivitySource = `package com.jellyflow.tv;

import android.app.UiModeManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public class MainActivity extends BridgeActivity {
    private static final String VAULT_PREFS = "jellyflow_secure_vault";
    private static final String VAULT_ENTRY = "server_creds_v1";
    private static final String KEYSTORE_ALIAS = "jellyflow_vault_aes_key";
    private boolean vaultBridgeRegistered = false;

    private boolean isTelevisionDevice() {
        UiModeManager uiModeManager = (UiModeManager) getSystemService(UI_MODE_SERVICE);
        return uiModeManager != null
            && uiModeManager.getCurrentModeType() == Configuration.UI_MODE_TYPE_TELEVISION;
    }

    private SecretKey getOrCreateVaultKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEYSTORE_ALIAS)) {
            KeyStore.SecretKeyEntry entry = (KeyStore.SecretKeyEntry) ks.getEntry(KEYSTORE_ALIAS, null);
            if (entry != null) {
                return entry.getSecretKey();
            }
        }
        KeyGenerator keyGen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEYSTORE_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        keyGen.init(spec);
        return keyGen.generateKey();
    }

    private class AndroidVaultBridge {
        @JavascriptInterface
        public void save(String jsonPayload) {
            if (jsonPayload == null || jsonPayload.length() > 4096) return;
            try {
                SharedPreferences prefs = getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    SecretKey key = getOrCreateVaultKey();
                    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                    cipher.init(Cipher.ENCRYPT_MODE, key);
                    byte[] iv = cipher.getIV();
                    byte[] encrypted = cipher.doFinal(jsonPayload.getBytes(StandardCharsets.UTF_8));
                    String encoded = "v1:"
                        + Base64.encodeToString(iv, Base64.NO_WRAP)
                        + ":"
                        + Base64.encodeToString(encrypted, Base64.NO_WRAP);
                    prefs.edit().putString(VAULT_ENTRY, encoded).apply();
                }
            } catch (Exception ignored) {
                // Fallback handled on JS side if KeyStore is unavailable
            }
        }

        @JavascriptInterface
        public String load() {
            try {
                SharedPreferences prefs = getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
                String stored = prefs.getString(VAULT_ENTRY, "");
                if (stored == null || !stored.startsWith("v1:")) return "";
                String[] parts = stored.split(":", 3);
                if (parts.length != 3 || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return "";
                byte[] iv = Base64.decode(parts[1], Base64.NO_WRAP);
                byte[] ciphertext = Base64.decode(parts[2], Base64.NO_WRAP);
                SecretKey key = getOrCreateVaultKey();
                Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
                cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, iv));
                byte[] plain = cipher.doFinal(ciphertext);
                return new String(plain, StandardCharsets.UTF_8);
            } catch (Exception ignored) {
                return "";
            }
        }

        @JavascriptInterface
        public void clear() {
            try {
                SharedPreferences prefs = getSharedPreferences(VAULT_PREFS, Context.MODE_PRIVATE);
                prefs.edit().remove(VAULT_ENTRY).apply();
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Intercept Android hardware Back & edge-swipe Back gesture across TV and smartphones:
        // forward to the web app for in-app navigation and NEVER finish/exit the app
        // (exiting happens exclusively via the system Home button).
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (bridge != null && bridge.getWebView() != null) {
                    WebView webView = bridge.getWebView();
                    webView.post(() -> webView.evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('jellyflow-android-back'));",
                        null
                    ));
                }
            }
        });

        // Apply safe-area padding for status bar, camera cutout, and gesture nav bar
        // ONLY on Android smartphones/tablets — Android TV remains 100% untouched.
        if (!isTelevisionDevice()) {
            Window window = getWindow();
            int obsidian = Color.parseColor("#09090B");
            window.setStatusBarColor(obsidian);
            window.setNavigationBarColor(obsidian);
            WindowInsetsControllerCompat controller =
                WindowCompat.getInsetsController(window, window.getDecorView());
            if (controller != null) {
                controller.setAppearanceLightStatusBars(false);
                controller.setAppearanceLightNavigationBars(false);
            }

            View content = findViewById(android.R.id.content);
            if (content != null) {
                content.setBackgroundColor(obsidian);
                ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                    Insets bars = windowInsets.getInsets(
                        WindowInsetsCompat.Type.systemBars()
                            | WindowInsetsCompat.Type.displayCutout()
                    );
                    v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                    return WindowInsetsCompat.CONSUMED;
                });
                ViewCompat.requestApplyInsets(content);
            }
        }
    }

    @Override
    public void onStart() {
        super.onStart();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.parseColor("#09090B"));
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setDomStorageEnabled(true);
            if (!vaultBridgeRegistered) {
                webView.addJavascriptInterface(new AndroidVaultBridge(), "JellyflowAndroidVault");
                vaultBridgeRegistered = true;
            }
            if (!isTelevisionDevice()) {
                settings.setUseWideViewPort(true);
                settings.setLoadWithOverviewMode(true);
                settings.setSupportZoom(false);
                settings.setBuiltInZoomControls(false);
                settings.setDisplayZoomControls(false);
                webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
                webView.setHorizontalScrollBarEnabled(false);
            }
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, mainActivitySource, 'utf8');
}

console.log('Android TV + Smartphone configuration applied successfully (Leanback banner, icons, HTTP LAN cleartext, WebView autoplay, phone safe-area insets).');
