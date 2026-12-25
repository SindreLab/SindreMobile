package sindre.mobile.screen;

import android.app.*;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaMetadataRetriever;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.*;

/** 一次、可见、有上限的本地录屏；不录音，不联网，不从启动广播或系统重启自动恢复。 */
public final class CaptureService extends Service {
  static final String START = "sindre.screen.START", GRANT = "projection_grant";
  private static final String STOP = "sindre.screen.STOP", CHANNEL = "sindre.user.screen-recording";
  private static final int NOTICE = 0x53435243;
  private final Handler main = new Handler(Looper.getMainLooper());
  private CaptureSession session;
  private MediaProjection projection;
  private VirtualDisplay display;
  private MediaRecorder recorder;
  private boolean running, finishing;
  private long deadline, began;
  private boolean sawNotice;
  private final MediaProjection.Callback revoked = new MediaProjection.Callback() {
    // 系统撤销、锁屏或其他录屏接管，不再交付此片段。
    @Override public void onStop() { end(false, CaptureSession.CANCELLED); }
  };
  private final Runnable tick = new Runnable() {
    @Override public void run() {
      if (!running || session == null) return;
      boolean visible = false;
      try {
        if (!notificationAvailable(CaptureService.this)) { end(false, CaptureSession.DENIED); return; }
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) for (android.service.notification.StatusBarNotification item : nm.getActiveNotifications()) {
          if (item.getId() == NOTICE) { visible = true; break; }
        }
      } catch (RuntimeException noVisibility) {
        // 无法核实用户仍有可见的停止入口时，不继续后台采集。
        end(false, CaptureSession.UNAVAILABLE); return;
      }
      if (visible) sawNotice = true;
      // 发布通知是异步的；已公开的停止入口一旦被用户移除，就结束并丢弃片段。
      if (!visible && (sawNotice || SystemClock.elapsedRealtime() - began > 10000L)) { end(false, CaptureSession.CANCELLED); return; }
      long remaining = deadline - SystemClock.elapsedRealtime();
      if (remaining <= 0) { end(true, null); return; }
      main.postDelayed(this, Math.min(1000L, remaining));
    }
  };

  static boolean notificationAvailable(Context context) {
    NotificationManager manager = context.getSystemService(NotificationManager.class);
    if (manager == null || !manager.areNotificationsEnabled()) return false;
    NotificationChannel c = manager.getNotificationChannel(CHANNEL);
    if (c == null) {
      c = new NotificationChannel(CHANNEL, "手动录屏", NotificationManager.IMPORTANCE_LOW);
      c.setDescription("录制时显示停止并保存操作，不使用麦克风");
      manager.createNotificationChannel(c);
      c = manager.getNotificationChannel(CHANNEL);
    }
    return c != null && c.getImportance() != NotificationManager.IMPORTANCE_NONE;
  }
  private Notification notice(CaptureSession s) {
    Intent stop = new Intent(this, CaptureService.class).setAction(STOP)
      .setData(Uri.parse("sindre-screen-stop:" + s.id)).putExtra(CaptureSession.EXTRA_ID, s.id);
    PendingIntent button = PendingIntent.getService(this, 0, stop, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    Notification.Builder b = new Notification.Builder(this, CHANNEL)
      .setSmallIcon(android.R.drawable.ic_media_play).setContentTitle("正在录屏")
      .setContentText("仅在本机录制无声视频。点此停止并保存。")
      .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(true).setUsesChronometer(true)
      .setCategory(Notification.CATEGORY_SERVICE).setContentIntent(button)
      .addAction(new Notification.Action.Builder(null, "停止并保存", button).build());
    if (Build.VERSION.SDK_INT >= 31) b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
    return b.build();
  }
  @Override public IBinder onBind(Intent i) { return null; }
  @Override public int onStartCommand(Intent intent, int flags, int startId) {
    if (intent == null) { stopSelf(startId); return START_NOT_STICKY; }
    String key = intent.getStringExtra(CaptureSession.EXTRA_ID);
    CaptureSession s = CaptureSession.find(key);
    if (STOP.equals(intent.getAction())) {
      if (s != null && s == session) end(true, null);
      else if (session == null) stopSelf(startId);
      return START_NOT_STICKY;
    }
    if (!START.equals(intent.getAction()) || s == null || !s.handedToService || session != null) {
      if (session == null) stopSelf(startId);
      return START_NOT_STICKY;
    }
    session = s; s.service = this;
    try {
      if (!notificationAvailable(this)) { end(false, CaptureSession.DENIED); return START_NOT_STICKY; }
      // Android 14+：先获得本次用户授权，再启动对应类型前台服务，之后才能 getMediaProjection。
      startForeground(NOTICE, notice(s), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
      Intent grant = Build.VERSION.SDK_INT >= 33 ? intent.getParcelableExtra(GRANT, Intent.class) : intent.getParcelableExtra(GRANT);
      MediaProjectionManager manager = getSystemService(MediaProjectionManager.class);
      if (manager == null || grant == null) { end(false, CaptureSession.UNAVAILABLE); return START_NOT_STICKY; }
      projection = manager.getMediaProjection(Activity.RESULT_OK, grant);
      if (projection == null) { end(false, CaptureSession.DENIED); return START_NOT_STICKY; }
      projection.registerCallback(revoked, main);
      int[] size = outputSize(s.width, s.height);
      recorder = Build.VERSION.SDK_INT >= 31 ? new MediaRecorder(this) : new MediaRecorder();
      recorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
      recorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
      recorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
      recorder.setVideoSize(size[0], size[1]);
      recorder.setVideoFrameRate(24);
      recorder.setVideoEncodingBitRate(3500000);
      recorder.setMaxFileSize(64L * 1024 * 1024);
      recorder.setOnErrorListener((r, what, extra) -> main.post(() -> end(false, CaptureSession.FAILED)));
      recorder.setOnInfoListener((r, what, extra) -> {
        if (what == MediaRecorder.MEDIA_RECORDER_INFO_MAX_FILESIZE_REACHED) main.post(() -> end(true, null));
      });
      recorder.setOutputFile(s.partial.getPath());
      recorder.prepare();
      display = projection.createVirtualDisplay("SindreMobile local recording", size[0], size[1],
          s.dpi, DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
          recorder.getSurface(), null, main);
      if (display == null) { end(false, CaptureSession.UNAVAILABLE); return START_NOT_STICKY; }
      recorder.start(); running = true; s.recordingStarted();
      began = SystemClock.elapsedRealtime(); deadline = began + s.seconds * 1000L;
      main.postDelayed(tick, 1000L);
    } catch (SecurityException e) { end(false, CaptureSession.DENIED); }
      catch (java.io.IOException | RuntimeException e) { end(false, CaptureSession.FAILED); }
    return START_NOT_STICKY;
  }

  private static int[] outputSize(int width, int height) {
    if (width < 2 || height < 2) throw new IllegalStateException("No visible display");
    double scale = Math.min(1.0, Math.min(1280.0 / Math.max(width, height), 720.0 / Math.min(width, height)));
    return new int[]{Math.max(2, ((int)(width * scale)) & ~1), Math.max(2, ((int)(height * scale)) & ~1)};
  }

  void end(boolean save, String reason) {
    if (finishing) return;
    finishing = true; main.removeCallbacks(tick);
    CaptureSession s = session;
    if (recorder != null) {
      if (running) {
        try { recorder.stop(); } catch (RuntimeException noFrames) { save = false; reason = CaptureSession.FAILED; }
      } else save = false;
    }
    running = false;
    if (display != null) { try { display.release(); } catch (RuntimeException ignored) {} display = null; }
    if (recorder != null) { try { recorder.release(); } catch (RuntimeException ignored) {} recorder = null; }
    if (projection != null) {
      try { projection.unregisterCallback(revoked); } catch (RuntimeException ignored) {}
      try { projection.stop(); } catch (RuntimeException ignored) {}
      projection = null;
    }
    stopForeground(STOP_FOREGROUND_REMOVE); stopSelf();
    if (s == null || CaptureSession.find(s.id) != s) return;
    if (!save) { s.fail(reason == null ? CaptureSession.CANCELLED : reason); return; }
    // 不将空文件、没有视频轨或无法读取时长的半成品标为成功。
    MediaMetadataRetriever metadata = new MediaMetadataRetriever();
    try {
      metadata.setDataSource(s.partial.getPath());
      String duration = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
      String video = metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO);
      if (!"yes".equals(video) || duration == null) { s.fail(CaptureSession.FAILED); return; }
      s.success(Long.parseLong(duration));
    } catch (RuntimeException badClip) { s.fail(CaptureSession.FAILED); }
      finally { try { metadata.release(); } catch (Exception ignored) {} }
  }
  @Override public void onDestroy() { if (!finishing && session != null) end(false, CaptureSession.CANCELLED); super.onDestroy(); }
  @Override public void onTaskRemoved(Intent root) { end(false, CaptureSession.CANCELLED); super.onTaskRemoved(root); }
}
