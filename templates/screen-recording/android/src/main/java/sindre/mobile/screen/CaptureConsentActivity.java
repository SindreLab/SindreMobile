package sindre.mobile.screen;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import java.lang.ref.WeakReference;

/** 每次显示本机说明，再由系统询问用户选择录制对象；不会替用户点击或缓存授权。 */
public final class CaptureConsentActivity extends Activity {
  private static final int NOTIFY = 601, PROJECT = 602;
  private CaptureSession session;
  @Override public void onCreate(Bundle state) {
    super.onCreate(state);
    session = CaptureSession.find(getIntent().getStringExtra(CaptureSession.EXTRA_ID));
    if (session == null) { finish(); return; }
    session.consent = new WeakReference<>(this);
    if (state != null) { session.fail(CaptureSession.CANCELLED); return; }
    AlertDialog dialog = new AlertDialog.Builder(this).setTitle("录制屏幕")
      .setMessage("仅在本机保存无声视频，最长 " + session.seconds + " 秒。接下来由系统选择屏幕或应用；可在录屏通知中随时停止并保存。")
      .setPositiveButton("继续", (d, w) -> requestNotification())
      .setNegativeButton("取消", (d, w) -> session.fail(CaptureSession.CANCELLED))
      .setOnCancelListener(d -> session.fail(CaptureSession.CANCELLED)).create();
    dialog.show();
  }
  private void requestNotification() {
    if (CaptureSession.find(session.id) == null) return;
    if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
      requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFY);
    } else requestProjection();
  }
  @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
    super.onRequestPermissionsResult(code, permissions, results);
    if (code != NOTIFY || session == null || CaptureSession.find(session.id) == null) return;
    if (results.length == 0 || results[0] != PackageManager.PERMISSION_GRANTED) session.fail(CaptureSession.DENIED);
    else requestProjection();
  }
  private void requestProjection() {
    try {
      if (!CaptureService.notificationAvailable(this)) { session.fail(CaptureSession.DENIED); return; }
      MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
      if (manager == null) { session.fail(CaptureSession.UNSUPPORTED); return; }
      // 保留系统的单应用/整个屏幕选择，不请求隐藏系统提示或强制捕获全屏。
      startActivityForResult(manager.createScreenCaptureIntent(), PROJECT);
    } catch (RuntimeException e) { session.fail(CaptureSession.UNAVAILABLE); }
  }
  @Override protected void onActivityResult(int request, int result, Intent data) {
    super.onActivityResult(request, result, data);
    if (request != PROJECT || session == null || CaptureSession.find(session.id) == null) return;
    if (result != RESULT_OK || data == null) { session.fail(CaptureSession.CANCELLED); return; }
    try {
      // 使用可见 Activity 的显示指标。系统选定的单应用窗口可在编码画面内按比例缩放。
      if (Build.VERSION.SDK_INT >= 30) {
        android.graphics.Rect r = getWindowManager().getMaximumWindowMetrics().getBounds();
        session.width = r.width(); session.height = r.height();
      } else {
        android.util.DisplayMetrics m = new android.util.DisplayMetrics();
        getWindowManager().getDefaultDisplay().getRealMetrics(m);
        session.width = m.widthPixels; session.height = m.heightPixels;
      }
      session.dpi = getResources().getConfiguration().densityDpi;
      session.handedToService = true;
      startForegroundService(new Intent(this, CaptureService.class)
        .setAction(CaptureService.START).putExtra(CaptureSession.EXTRA_ID, session.id)
        .putExtra(CaptureService.GRANT, data));
      finish();
    } catch (RuntimeException e) { session.fail(CaptureSession.UNAVAILABLE); }
  }
  @Override protected void onDestroy() {
    if (session != null && !session.handedToService && CaptureSession.find(session.id) != null) session.fail(CaptureSession.CANCELLED);
    super.onDestroy();
  }
}
