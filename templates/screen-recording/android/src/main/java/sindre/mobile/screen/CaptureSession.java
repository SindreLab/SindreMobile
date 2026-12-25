package sindre.mobile.screen;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.io.File;
import java.lang.ref.WeakReference;
import java.util.UUID;
import java.util.regex.Pattern;

/** 每次用户确认只对应一个进程内会话。令牌不落盘，进程重建后不能复用。 */
final class CaptureSession {
  static final String UNAVAILABLE = "ERR_SCREEN_UNAVAILABLE", DENIED = "ERR_SCREEN_DENIED",
      CANCELLED = "ERR_SCREEN_CANCELLED", FAILED = "ERR_SCREEN_FAILED", UNSUPPORTED = "ERR_SCREEN_UNSUPPORTED";
  static final String EXTRA_ID = "session_id";
  private static final Pattern UUID_NAME = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
  private static CaptureSession current;
  final String id = UUID.randomUUID().toString();
  final Context app;
  final int seconds;
  final Object owner;
  final Listener listener;
  final Handler main = new Handler(Looper.getMainLooper());
  private final Runnable expired = () -> fail(CANCELLED);
  WeakReference<CaptureConsentActivity> consent = new WeakReference<>(null);
  CaptureService service;
  boolean handedToService;
  int width, height, dpi;
  final File partial, completed;

  interface Listener {
    void success(String id, String uri, long bytes, long durationMs);
    void failed(String code);
  }
  private CaptureSession(Activity activity, int seconds, Object owner, Listener listener) {
    this.app = activity.getApplicationContext();
    this.owner = owner;
    this.listener = listener;
    this.seconds = seconds;
    File dir = new File(app.getCacheDir(), "sindre-screen-recordings");
    partial = new File(dir, id + ".part");
    completed = new File(dir, id + ".mp4");
  }
  static void open(Activity activity, int seconds, Object owner, Listener listener) {
    if (Build.VERSION.SDK_INT < 29) { listener.failed(UNSUPPORTED); return; }
    if (current != null || activity.isFinishing() || activity.isDestroyed() || !activity.hasWindowFocus()) {
      listener.failed(UNAVAILABLE); return;
    }
    if (seconds < 1 || seconds > 120) { listener.failed(FAILED); return; }
    CaptureSession s = new CaptureSession(activity, seconds, owner, listener);
    current = s;
    try {
      File dir = s.partial.getParentFile();
      if (dir == null || (!dir.mkdirs() && !dir.isDirectory())) { s.fail(FAILED); return; }
      // 只清理本模块专有的临时文件。已交付片段默认保留至显式释放或 24 小时后再次使用。
      long total = 0, now = System.currentTimeMillis();
      File[] entries = dir.listFiles();
      if (entries == null) { s.fail(FAILED); return; }
      for (File f : entries) {
        String name = f.getName();
        if (name.length() > 36 && UUID_NAME.matcher(name.substring(0, 36)).matches()) {
          if (name.endsWith(".part") || (name.endsWith(".mp4") && now - f.lastModified() > 86400000L)) f.delete();
          if (f.exists()) total += f.length();
        }
      }
      if (total > 256L * 1024 * 1024 || dir.getUsableSpace() < 80L * 1024 * 1024) {
        s.fail(UNAVAILABLE); return;
      }
      activity.startActivity(new Intent(activity, CaptureConsentActivity.class).putExtra(EXTRA_ID, s.id));
      s.main.postDelayed(s.expired, 90000L);
    } catch (RuntimeException e) { s.fail(FAILED); }
  }
  static CaptureSession find(String id) { return id != null && current != null && current.id.equals(id) ? current : null; }
  static boolean stopFor(Object owner) {
    CaptureSession s = current;
    if (s == null || s.owner != owner) return false;
    if (s.service == null) { s.fail(CANCELLED); return true; }
    s.service.end(true, null);
    return true;
  }
  static void abandon(Object owner) {
    CaptureSession s = current;
    if (s == null || s.owner != owner) return;
    if (s.service != null) s.service.end(false, CANCELLED); else s.fail(CANCELLED);
  }
  static boolean releaseClip(Context ctx, String id) {
    if (id == null || !UUID_NAME.matcher(id).matches()) return false;
    return new File(new File(ctx.getCacheDir(), "sindre-screen-recordings"), id + ".mp4").delete();
  }
  void recordingStarted() { main.removeCallbacks(expired); }
  void fail(String code) {
    if (current != this) return;
    close();
    partial.delete(); completed.delete();
    listener.failed(code);
  }
  void success(long durationMs) {
    if (current != this) return;
    if (durationMs <= 0 || partial.length() <= 0 || !partial.renameTo(completed)) { fail(FAILED); return; }
    close();
    listener.success(id, Uri.fromFile(completed).toString(), completed.length(), durationMs);
  }
  private void close() {
    current = null; main.removeCallbacks(expired);
    CaptureConsentActivity a = consent.get();
    if (a != null && !a.isFinishing()) a.finish();
    consent.clear(); service = null;
  }
}
