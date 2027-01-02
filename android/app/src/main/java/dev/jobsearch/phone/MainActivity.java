package dev.jobsearch.phone;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.graphics.pdf.PdfRenderer;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The one screen. Its page is packed in the app (assets/app.html) and can load nothing else: what
 * it shows comes through the bridge below, and a link opens in the person's browser.
 */
public final class MainActivity extends Activity {
    private static final String HOME = "https://app.jobsearch.invalid/";
    static volatile boolean visible;
    private final ExecutorService work = Executors.newFixedThreadPool(3);
    private final List<byte[]> pages = Collections.synchronizedList(new ArrayList<>());
    private WebView web;
    private Sync sync;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        sync = new Sync(this);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.getSettings().setJavaScriptEnabled(true);
        // For which stamps were seen, by id. Cleared when the phone is disconnected.
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setBuiltInZoomControls(false);
        web.setWebViewClient(new Client());
        web.addJavascriptInterface(new Bridge(), "Phone");
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(getColor(R.color.mat));
        root.addView(web);
        root.setOnApplyWindowInsetsListener((v, in) -> pad(v, in));
        setContentView(root);
        if (Build.VERSION.SDK_INT >= 30) {
            // The mat behind the bars is dark green in both themes, so their icons stay light.
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) c.setSystemBarsAppearance(0, light);
        }
        if (Build.VERSION.SDK_INT >= 33) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
        }
        if (sync.paired()) CheckJob.schedule(this);
        web.loadUrl(HOME);
    }

    /** The widget names the screen it wants. Anything else, from wherever it came, opens the first one. */
    private static String screenOf(Intent i) {
        return i != null && "sent".equals(i.getStringExtra("screen")) ? "sent" : "needs";
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        if (i.hasExtra("screen")) web.evaluateJavascript("window.go && window.go('" + screenOf(i) + "')", null);
    }

    private static WindowInsets pad(View v, WindowInsets in) {
        if (Build.VERSION.SDK_INT >= 30) {
            Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            v.setPadding(i.left, i.top, i.right, i.bottom);
            return WindowInsets.CONSUMED;
        }
        return v.onApplyWindowInsets(in);
    }

    private void back() {
        web.evaluateJavascript("window.goBack()", r -> {
            if (!"true".equals(r)) moveTaskToBack(true);
        });
    }

    /** Android 12 and earlier. Later ones call the callback registered above. */
    @Override
    @SuppressWarnings("deprecation")
    @SuppressLint("GestureBackNavigation")
    public void onBackPressed() {
        back();
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        ((View) web.getParent()).setBackgroundColor(getColor(R.color.mat));
    }

    @Override
    protected void onResume() {
        super.onResume();
        visible = true;
        web.evaluateJavascript("window.shown && window.shown(true)", null);
    }

    @Override
    protected void onPause() {
        visible = false;
        web.evaluateJavascript("window.shown && window.shown(false)", null);
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        work.shutdown();
        web.destroy();
        super.onDestroy();
    }

    /** Hands an answer to the page. The words travel as one JSON string, never as script. */
    private void answer(String call, JSONObject out) {
        runOnUiThread(() -> {
            if (!isDestroyed()) web.evaluateJavascript("window.answered(" + JSONObject.quote(call) + "," + JSONObject.quote(out.toString()).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ")", null);
        });
    }

    private interface Job {
        JSONObject run() throws IOException, JSONException;
    }

    private void later(String call, Job job) {
        work.execute(() -> {
            JSONObject out;
            try {
                try {
                    out = job.run();
                    Widget.redraw(this);
                } catch (java.net.UnknownHostException | java.net.SocketException | java.net.SocketTimeoutException e) {
                    out = new JSONObject().put("error", "No connection right now.");
                } catch (IOException | RuntimeException e) {
                    out = new JSONObject().put("error", e.getMessage() == null ? "That did not work." : e.getMessage());
                }
                answer(call, out);
            } catch (JSONException e) {
                throw new IllegalStateException(e);
            }
        });
    }

    private JSONObject paired(String code) throws IOException, JSONException {
        sync.pair(code);
        runOnUiThread(() -> {
            CheckJob.schedule(this);
            if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[] {Manifest.permission.POST_NOTIFICATIONS}, 1);
        });
        return sync.all();
    }

    /** What the page may ask for. Only the packed page is ever loaded, so only it can. */
    private final class Bridge {
        @JavascriptInterface
        public String have() throws JSONException {
            return sync.all().toString();
        }

        @JavascriptInterface
        public void scan(String call) {
            runOnUiThread(() -> GmsBarcodeScanning.getClient(MainActivity.this, new GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).enableAutoZoom().build())
                .startScan()
                .addOnSuccessListener(b -> later(call, () -> paired(b.getRawValue() == null ? "" : b.getRawValue())))
                .addOnCanceledListener(() -> later(call, () -> new JSONObject().put("error", "")))
                .addOnFailureListener(e -> later(call, () -> new JSONObject().put("error", "The scanner is not ready on this phone yet. Try again in a minute, or paste the code instead."))));
        }

        @JavascriptInterface
        public void pair(String call, String code) {
            later(call, () -> paired(code));
        }

        @JavascriptInterface
        public void unpair() {
            sync.unpair();
            CheckJob.cancel(MainActivity.this);
            Widget.redraw(MainActivity.this);
        }

        @JavascriptInterface
        public String start() {
            return screenOf(getIntent());
        }

        @JavascriptInterface
        public boolean addWidget() {
            return Widget.add(MainActivity.this);
        }

        @JavascriptInterface
        public void refresh(String call) {
            later(call, () -> {
                sync.refresh();
                Notices.check(MainActivity.this, sync, visible);
                return sync.all();
            });
        }

        @JavascriptInterface
        public void tap(String call, String tap, String label) {
            later(call, () -> {
                sync.tap(new JSONObject(tap), label);
                return sync.all();
            });
        }

        @JavascriptInterface
        public void takeBack(String call, String name) {
            later(call, () -> {
                boolean back = sync.takeBack(name);
                return sync.all().put("back", back);
            });
        }

        /** Draws a document's pages. The page then asks for each as a picture. */
        @JavascriptInterface
        public void paper(String call, String id, String kind) {
            later(call, () -> {
                JSONObject d = sync.paper(id, kind);
                return new JSONObject().put("pages", draw(Base64.getDecoder().decode(d.getString("pdf")))).put("mark", d.getString("mark"));
            });
        }
    }

    private synchronized int draw(byte[] pdf) throws IOException {
        File f = File.createTempFile("paper", ".pdf", getCacheDir());
        try {
            try (FileOutputStream out = new FileOutputStream(f)) {
                out.write(pdf);
            }
            pages.clear();
            try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(f, ParcelFileDescriptor.MODE_READ_ONLY); PdfRenderer r = new PdfRenderer(fd)) {
                for (int i = 0; i < Math.min(r.getPageCount(), 6); i++) {
                    try (PdfRenderer.Page p = r.openPage(i)) {
                        int w = 1600;
                        Bitmap b = Bitmap.createBitmap(w, Math.max(1, w * p.getHeight() / p.getWidth()), Bitmap.Config.ARGB_8888);
                        b.eraseColor(Color.WHITE);
                        p.render(b, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);
                        ByteArrayOutputStream png = new ByteArrayOutputStream();
                        b.compress(Bitmap.CompressFormat.PNG, 100, png);
                        b.recycle();
                        pages.add(png.toByteArray());
                    }
                }
            }
            return pages.size();
        } finally {
            f.delete();
        }
    }

    private final class Client extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
            Uri u = req.getUrl();
            try {
                if (u.toString().equals(HOME)) return new WebResourceResponse("text/html", "utf-8", getAssets().open("app.html"));
                if (u.toString().equals(HOME + "look.css")) return new WebResourceResponse("text/css", "utf-8", getAssets().open("look.css"));
                if (u.toString().equals(HOME + "look.js")) return new WebResourceResponse("text/javascript", "utf-8", getAssets().open("look.js"));
                if (u.toString().startsWith(HOME + "page/")) return new WebResourceResponse("image/png", null, new ByteArrayInputStream(pages.get(Integer.parseInt(u.getLastPathSegment()))));
            } catch (IOException | RuntimeException e) {
                // answered as nothing, below
            }
            return new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        }

        @Override
        public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
            Uri u = req.getUrl();
            if ("https".equals(u.getScheme()) || "http".equals(u.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                } catch (android.content.ActivityNotFoundException e) {
                    // no browser on this phone
                }
            }
            return true;
        }
    }
}
