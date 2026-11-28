package cn.yingyu.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.SeekBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.PlaybackParameters;
import androidx.media3.common.Player;
import androidx.media3.common.Timeline;
import androidx.media3.common.Tracks;
import androidx.media3.common.TrackGroup;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.TrackSelectionParameters;
import androidx.media3.datasource.DefaultDataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.ExoPlaybackException;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.MediaSession;
import androidx.media3.ui.AspectRatioFrameLayout;
import androidx.media3.ui.PlayerView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;

/** Full-movie controls map onto the server's bounded HLS window, including after it slides. */
@androidx.annotation.OptIn(markerClass = androidx.media3.common.util.UnstableApi.class)
public final class PlaybackActivity extends Activity {
    private static final int INK = Color.rgb(9, 15, 18), MINT = Color.rgb(156, 239, 208);
    private static final double[] RATES = {.5,.75,1,1.25,1.5,2,2.5,3,3.5,4,4.5,5};
    private static final String[] ORDERS = {"顺序播放", "单集循环", "列表循环", "随机播放"};
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final java.util.Random random = new java.util.Random();
    private final java.util.Set<String> unclaimedSessions = Collections.synchronizedSet(new java.util.HashSet<>());
    private volatile long generation;
    private volatile boolean stopped, destroyed;
    private ApiClient api;
    private SharedPreferences prefs;
    private ExoPlayer player;
    private MediaSession mediaSession;
    private TrackSelectionParameters rememberedTracks;
    private PlayerView surface;
    private FrameLayout root;
    private LinearLayout controls, errorPanel;
    private ProgressBar spinner;
    private TextView title, details, clock, errorText;
    private SeekBar seek;
    private Button playButton, speedButton, audioButton, subButton, orderButton, aspectButton;
    private JSONObject item, info;
    private JSONArray queue = new JSONArray();
    private String id, sessionId = "", videoMode = "copy";
    private double duration, offset, frozen, rate = 1, pendingSeek = Double.NaN;
    private double initialTarget;
    private boolean waitingForInitialSeek;
    private int order, audioIndex = -1, subtitleIndex = -1, quality, aspect, recoveries;
    private boolean loading, expired, hls, forceCompatible, wantPlaying = true, dragging, ready, frameRendered, internalChange;
    private long pausedAt, lastInteraction, lastSave;
    private double restoredPosition = -1;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        api = new ApiClient(this); prefs = getSharedPreferences("yingyu_player", MODE_PRIVATE);
        rate = prefs.getFloat("rate", 1); if (!validRate(rate)) rate = 1;
        order = Math.max(0, Math.min(3, prefs.getInt("order", 0)));
        id = saved != null ? saved.getString("id") : getIntent().getStringExtra("id");
        if (saved != null) { restoredPosition = saved.getDouble("position", 0); wantPlaying = saved.getBoolean("playing", true); }
        buildUi();
        if (id == null || !id.matches("[a-f0-9]{24}") || !api.hasServer()) { showError("视频地址无效，请返回片库重新选择。", false); return; }
        createPlayer(); loadMetadata(id);
        main.post(tick);
    }
    private int dp(float n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private TextView text(String value, int sp, int color) { TextView t = new TextView(this); t.setText(value); t.setTextSize(sp); t.setTextColor(color); return t; }
    private GradientDrawable shape(int color, int stroke) { GradientDrawable d = new GradientDrawable(); d.setColor(color); d.setCornerRadius(dp(10)); if (stroke != 0) d.setStroke(dp(2), stroke); return d; }
    private Button button(String label, Runnable action) {
        Button b = new Button(this); b.setText(label); b.setTextSize(13); b.setAllCaps(false); b.setTextColor(Color.WHITE); b.setMinHeight(dp(44)); b.setMinimumHeight(dp(44)); b.setMinWidth(dp(64)); b.setPadding(dp(14), 0, dp(14), 0); b.setBackground(shape(0x66323c40, 0));
        b.setOnFocusChangeListener((v, focused) -> { b.setBackground(shape(focused ? MINT : 0x66323c40, focused ? Color.WHITE : 0)); b.setTextColor(focused ? INK : Color.WHITE); lastInteraction = android.os.SystemClock.elapsedRealtime(); });
        b.setOnClickListener(v -> { touchControls(); action.run(); }); return b;
    }
    private void addButton(LinearLayout row, Button button) { LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(0, dp(44), 1); p.setMargins(dp(4), dp(3), dp(4), dp(3)); row.addView(button, p); }
    private void buildUi() {
        root = new FrameLayout(this); root.setBackgroundColor(Color.BLACK); setContentView(root);
        surface = new PlayerView(this); surface.setUseController(false); surface.setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER); surface.setKeepContentOnPlayerReset(true); surface.setFocusable(false); root.addView(surface, new FrameLayout.LayoutParams(-1, -1));
        spinner = new ProgressBar(this); spinner.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(MINT)); spinner.setContentDescription("加载中"); FrameLayout.LayoutParams spin = new FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER); root.addView(spinner, spin);
        controls = new LinearLayout(this); controls.setOrientation(LinearLayout.VERTICAL); controls.setPadding(dp(28), dp(18), dp(28), dp(22)); controls.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, new int[]{0x00000000, 0xd9090f12, 0xf7090f12}));
        FrameLayout.LayoutParams cp = new FrameLayout.LayoutParams(-1, -2, Gravity.BOTTOM); root.addView(controls, cp);
        title = text("映屿影院", 23, Color.WHITE); title.setTypeface(Typeface.DEFAULT, Typeface.BOLD); title.setMaxLines(1); title.setEllipsize(android.text.TextUtils.TruncateAt.END); controls.addView(title);
        details = text("", 12, 0xffb2c4c0); details.setPadding(0, dp(5), 0, dp(8)); controls.addView(details);
        LinearLayout timeline = new LinearLayout(this); timeline.setGravity(Gravity.CENTER_VERTICAL);
        seek = new SeekBar(this); seek.setMax(10000); seek.setProgressTintList(android.content.res.ColorStateList.valueOf(MINT)); seek.setThumbTintList(android.content.res.ColorStateList.valueOf(MINT)); timeline.addView(seek, new LinearLayout.LayoutParams(0, dp(42), 1));
        clock = text("00:00 / 00:00", 13, Color.WHITE); clock.setGravity(Gravity.END); timeline.addView(clock, new LinearLayout.LayoutParams(dp(155), -2)); controls.addView(timeline);
        seek.setOnFocusChangeListener((v, f) -> { if (f) touchControls(); });
        seek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            public void onStartTrackingTouch(SeekBar bar) { dragging = true; touchControls(); }
            public void onProgressChanged(SeekBar bar, int value, boolean user) { if (user) { touchControls(); double target = duration * value / 10000d; clock.setText(time(target) + " / " + time(duration)); if (!dragging) scheduleSeek(target); } }
            public void onStopTrackingTouch(SeekBar bar) { dragging = false; seekTo(duration * bar.getProgress() / 10000d); }
        });
        LinearLayout row1 = new LinearLayout(this), row2 = new LinearLayout(this);
        playButton = button("暂停", this::togglePlayback);
        addButton(row1, button("上一集", () -> next(-1, false))); addButton(row1, playButton); addButton(row1, button("下一集", () -> next(1, false))); addButton(row1, button("播放列表", this::showQueue));
        speedButton = button(rateLabel(), this::showRates); addButton(row1, speedButton);
        audioButton = button("音轨", this::showAudio); subButton = button("字幕", this::showSubtitles); orderButton = button(ORDERS[order], this::showOrder); aspectButton = button("画面 · 适应", this::showAspect);
        addButton(row2, audioButton); addButton(row2, subButton); addButton(row2, orderButton); addButton(row2, aspectButton); controls.addView(row1); controls.addView(row2);
        errorPanel = new LinearLayout(this); errorPanel.setOrientation(LinearLayout.VERTICAL); errorPanel.setPadding(dp(28), dp(22), dp(28), dp(22)); errorPanel.setBackground(shape(0xf01a2428, 0)); errorPanel.setGravity(Gravity.CENTER);
        errorText = text("", 18, Color.WHITE); errorText.setGravity(Gravity.CENTER); errorPanel.addView(errorText);
        LinearLayout actions = new LinearLayout(this); actions.setGravity(Gravity.CENTER); actions.setPadding(0, dp(18), 0, 0); actions.addView(button("重新加载", () -> { recoveries = 0; if (info == null) loadMetadata(id); else open(frozen, wantPlaying); })); actions.addView(button("返回片库", this::finish)); errorPanel.addView(actions);
        FrameLayout.LayoutParams ep = new FrameLayout.LayoutParams(dp(540), -2, Gravity.CENTER); root.addView(errorPanel, ep); errorPanel.setVisibility(View.GONE); touchControls();
    }
    private void createPlayer() {
        DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory().setConnectTimeoutMs(7000).setReadTimeoutMs(45000).setUserAgent("Yingyu-TV/1.0");
        if (!api.cookie().isEmpty()) http.setDefaultRequestProperties(Collections.singletonMap("Cookie", api.cookie()));
        DefaultDataSource.Factory data = new DefaultDataSource.Factory(this, http);
        DefaultLoadControl buffer = new DefaultLoadControl.Builder().setBufferDurationsMs(6000, 18000, 500, 1500).setBackBuffer(8000, true).build();
        player = new ExoPlayer.Builder(this, new DefaultRenderersFactory(this).setEnableDecoderFallback(true)).setMediaSourceFactory(new DefaultMediaSourceFactory(data)).setLoadControl(buffer).build();
        player.setAudioAttributes(new AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true); player.setHandleAudioBecomingNoisy(true);
        if (rememberedTracks != null) player.setTrackSelectionParameters(rememberedTracks);
        player.addListener(new Player.Listener() {
            @Override public void onTimelineChanged(Timeline timeline, int reason) { completeInitialSeek(); }
            @Override public void onPlaybackStateChanged(int state) {
                if (stopped || expired || destroyed) return;
                if (state == Player.STATE_BUFFERING) { if (ready && !loading) frozen = position(); loading = true; spinner.setVisibility(View.VISIBLE); }
                if (state == Player.STATE_READY) { ready = true; loading = !frameRendered; spinner.setVisibility(frameRendered ? View.GONE : View.VISIBLE); errorPanel.setVisibility(View.GONE); if (!wantPlaying && pausedAt == 0) pausedAt = android.os.SystemClock.elapsedRealtime(); }
                if (state == Player.STATE_ENDED && ready) { frozen = Math.min(duration, position()); saveProgress(); next(1, true); }
                updateControls();
            }
            @Override public void onPlayWhenReadyChanged(boolean playing, int reason) {
                if (waitingForInitialSeek && playing && !internalChange) { wantPlaying = true; internalChange = true; player.pause(); internalChange = false; return; }
                if (!internalChange && !expired && !stopped) { wantPlaying = playing; pausedAt = playing ? 0 : android.os.SystemClock.elapsedRealtime(); if (!playing) saveProgress(); }
                updateControls();
            }
            @Override public void onPlayerError(PlaybackException error) { playbackError(error); }
            @Override public void onRenderedFirstFrame() { if (!stopped && !expired && !destroyed && !waitingForInitialSeek) { frameRendered = true; if (player != null && player.getPlaybackState() == Player.STATE_READY) { loading = false; spinner.setVisibility(View.GONE); } } }
        });
        surface.setPlayer(player);
        try {
            mediaSession = new MediaSession.Builder(this, player).setCallback(new MediaSession.Callback() {
                @Override public MediaSession.ConnectionResult onConnect(MediaSession session, MediaSession.ControllerInfo controller) {
                    // System controls cannot treat the rolling HLS window as a whole movie.
                    // Full-timeline seeks and queue changes are handled by the TV controls.
                    Player.Commands commands = player.getAvailableCommands().buildUpon().remove(Player.COMMAND_SEEK_IN_CURRENT_MEDIA_ITEM).remove(Player.COMMAND_SEEK_BACK).remove(Player.COMMAND_SEEK_FORWARD).remove(Player.COMMAND_SEEK_TO_DEFAULT_POSITION).remove(Player.COMMAND_SEEK_TO_MEDIA_ITEM).remove(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM).remove(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM).remove(Player.COMMAND_SEEK_TO_NEXT).remove(Player.COMMAND_SEEK_TO_PREVIOUS).build();
                    return new MediaSession.ConnectionResult.AcceptedResultBuilder(session).setAvailablePlayerCommands(commands).build();
                }
            }).build();
        } catch (Exception ignored) {}
    }
    private void loadMetadata(String mediaId) {
        long token = ++generation; loading = true; ready = false; spinner.setVisibility(View.VISIBLE); errorPanel.setVisibility(View.GONE);
        submit(() -> {
            try {
                if (!valid(token)) return;
                JSONObject media = api.get("/api/media/" + mediaId);
                if (!valid(token)) return;
                JSONObject description = api.get("/api/playback/" + mediaId);
                main.post(() -> {
                    if (!valid(token)) return;
                    item = media.optJSONObject("item"); info = description; queue = media.optJSONArray("queue"); if (queue == null) queue = new JSONArray();
                    duration = info.optDouble("duration", 0); videoMode = "copy";
                    JSONObject audio = info.optJSONObject("audio"); audioIndex = audio == null ? -1 : audio.optInt("index", -1);
                    title.setText(item == null ? "映屿" : item.optString("title", item.optString("name")));
                    JSONObject progress = item == null ? null : item.optJSONObject("progress");
                    double target = restoredPosition >= 0 ? restoredPosition : progress == null ? 0 : progress.optDouble("position", 0); restoredPosition = -1;
                    if (target >= duration - 5) target = 0;
                    seek.setKeyProgressIncrement(Math.max(1, (int) Math.round(100000d / Math.max(10, duration))));
                    open(target, wantPlaying);
                });
            } catch (Exception error) { main.post(() -> { if (valid(token)) showError(message(error), error instanceof ApiClient.ApiException && ((ApiClient.ApiException) error).status == 401); }); }
        });
    }
    private boolean valid(long token) { return token == generation && !stopped && !destroyed; }
    private void submit(Runnable action) { try { io.execute(action); } catch (RejectedExecutionException ignored) {} }
    private void closeSession(String session) { if (session == null || session.isEmpty()) return; try { api.post("/api/playback/close", new JSONObject().put("sessionId", session)); } catch (Exception ignored) {} finally { unclaimedSessions.remove(session); } }
    private void open(double target, boolean autoplay) {
        if (info == null || stopped || destroyed) return;
        frozen = clamp(target); wantPlaying = autoplay; loading = true; ready = false; frameRendered = false; waitingForInitialSeek = false; expired = false; pausedAt = 0; pendingSeek = Double.NaN; main.removeCallbacks(performSeek);
        spinner.setVisibility(View.VISIBLE); errorPanel.setVisibility(View.GONE);
        final long token = ++generation; final String mediaId = id, old = sessionId; sessionId = "";
        final double start = frozen, speed = rate;
        hls = forceCompatible;
        final boolean compatible = hls; final String requestedVideo = "copy";
        final int selectedAudio = audioIndex;
        internalChange = true; player.pause(); player.stop(); player.clearMediaItems(); internalChange = false;
        submit(() -> {
            closeSession(old);
            if (!valid(token)) return;
            JSONObject stream = null;
            try {
                if (compatible) { double prepareFrom = requestedVideo.equals("copy") ? Math.max(0, start - 6) : start; JSONObject request = new JSONObject().put("start", prepareFrom).put("videoMode", requestedVideo).put("rate", speed).put("preserveVideo", true); if (selectedAudio >= 0) request.put("audioIndex", selectedAudio); stream = api.post("/api/playback/" + mediaId, request); unclaimedSessions.add(stream.optString("sessionId")); }
                if (!valid(token)) { if (stream != null) closeSession(stream.optString("sessionId")); return; }
                final JSONObject result = stream;
                main.post(() -> {
                    if (!valid(token)) { if (result != null) submit(() -> closeSession(result.optString("sessionId"))); return; }
                    sessionId = result == null ? "" : result.optString("sessionId"); unclaimedSessions.remove(sessionId); offset = result == null ? 0 : result.optDouble("offset", start); videoMode = result == null ? requestedVideo : result.optString("videoMode", requestedVideo);
                    duration = result == null ? duration : result.optDouble("duration", duration);
                    initialTarget = start; waitingForInitialSeek = compatible && start - offset > .05;
                    MediaItem.Builder media = new MediaItem.Builder().setUri(api.url(result == null ? "/media/" + mediaId : result.optString("url"))).setMediaMetadata(new MediaMetadata.Builder().setTitle(item == null ? "映屿" : item.optString("title")).build());
                    if (compatible) media.setMimeType(MimeTypes.APPLICATION_M3U8);
                    addSubtitle(media);
                    internalChange = true;
                    player.setMediaItem(media.build(), compatible ? 0 : Math.round(start * 1000)); player.setPlaybackParameters(new PlaybackParameters((float) rate)); player.prepare(); player.setPlayWhenReady(wantPlaying && !waitingForInitialSeek); internalChange = false;
                    details.setText(videoDetails(result)); touchControls(); updateControls();
                    main.postDelayed(() -> { if (valid(token) && !frameRendered && errorPanel.getVisibility() != View.VISIBLE) { frozen = position(); showError("暂时没有获取到视频画面，请检查设备解码支持、电脑服务与网络。", false); } }, 35000);
                });
            } catch (Exception error) {
                if (stream != null) closeSession(stream.optString("sessionId"));
                main.post(() -> { if (valid(token)) showError(message(error), error instanceof ApiClient.ApiException && ((ApiClient.ApiException) error).status == 401); });
            }
        });
    }
    private void addSubtitle(MediaItem.Builder media) {
        JSONArray tracks = info.optJSONArray("subtitles"); if (tracks == null || subtitleIndex < 0) return;
        for (int i = 0; i < tracks.length(); i++) { JSONObject track = tracks.optJSONObject(i); if (track == null || track.optInt("index", -1) != subtitleIndex || !track.optBoolean("supported")) continue;
            String path = track.optString("url", ""); if (path.isEmpty()) return;
            MediaItem.SubtitleConfiguration subtitle = new MediaItem.SubtitleConfiguration.Builder(android.net.Uri.parse(api.url(path + "?start=" + String.format(Locale.US, "%.3f", hls ? offset : 0)))).setMimeType(MimeTypes.TEXT_VTT).setLanguage(track.optString("language", "und")).setLabel(trackLabel(track)).setSelectionFlags(C.SELECTION_FLAG_DEFAULT).build();
            media.setSubtitleConfigurations(Collections.singletonList(subtitle)); return;
        }
    }
    private String videoDetails(JSONObject stream) {
        JSONObject video = info.optJSONObject("video"); String resolution = video == null ? "" : video.optInt("width") + " × " + video.optInt("height") + "  ·  " + video.optString("codec").toUpperCase(Locale.ROOT);
        return resolution + "   ·   " + (stream == null ? "原文件 · 电视原生音频" : videoMode.equals("h264") ? "H.264 兼容画质 · AAC 音频" : "原画 · AAC 兼容音频");
    }
    private double windowStart() {
        if (!hls || player == null || player.getCurrentTimeline().isEmpty()) return 0;
        Timeline.Window window = player.getCurrentTimeline().getWindow(player.getCurrentMediaItemIndex(), new Timeline.Window());
        return Math.max(0, window.getPositionInFirstPeriodMs() / 1000d);
    }
    private void completeInitialSeek() {
        if (!waitingForInitialSeek || player == null || stopped || expired || player.getCurrentTimeline().isEmpty()) return;
        Timeline.Window window = player.getCurrentTimeline().getWindow(player.getCurrentMediaItemIndex(), new Timeline.Window());
        if (window.getDurationMs() == C.TIME_UNSET) return;
        long target = PlaybackMath.initialSeekMillis(initialTarget, offset, window.getPositionInFirstPeriodMs() / 1000d, window.getDurationMs() / 1000d);
        if (target < 0) return;
        waitingForInitialSeek = false; frameRendered = false;
        internalChange = true; player.seekTo(target); player.setPlayWhenReady(wantPlaying); internalChange = false;
    }
    private double position() { return loading || expired || player == null || !ready ? frozen : PlaybackMath.position(duration, offset, windowStart(), player.getCurrentPosition() / 1000d); }
    private double clamp(double target) { return PlaybackMath.clampTarget(duration, target); }
    private void seekTo(double target) {
        if (info == null || stopped) return; target = clamp(target); pendingSeek = Double.NaN;
        if (!hls && !expired && ready) { player.seekTo(Math.round(target * 1000)); frozen = target; saveProgress(); return; }
        long local = player == null ? -1 : PlaybackMath.bufferedSeekMillis(target, offset, windowStart(), player.getCurrentPosition() / 1000d, player.getBufferedPosition() / 1000d);
        if (hls && ready && !loading && !expired && local >= 0) { player.seekTo(local); frozen = target; saveProgress(); }
        else open(target, wantPlaying);
    }
    private void scheduleSeek(double target) { pendingSeek = clamp(target); main.removeCallbacks(performSeek); main.postDelayed(performSeek, 300); }
    private final Runnable performSeek = () -> { if (PlaybackMath.finite(pendingSeek)) seekTo(pendingSeek); };
    private void togglePlayback() {
        touchControls();
        if (info == null) return;
        if (expired) { wantPlaying = true; open(frozen >= duration - 1 ? 0 : frozen, true); return; }
        wantPlaying = !wantPlaying;
        if (player != null) { internalChange = true; player.setPlayWhenReady(wantPlaying && !waitingForInitialSeek); internalChange = false; }
        pausedAt = wantPlaying ? 0 : android.os.SystemClock.elapsedRealtime(); updateControls(); if (!wantPlaying) saveProgress();
    }
    private void playbackError(PlaybackException error) {
        if (stopped || destroyed || expired) return;
        frozen = position(); loading = false; ready = false;
        Throwable cause = error; boolean unauthorized = false;
        while (cause != null) { if (cause instanceof HttpDataSource.InvalidResponseCodeException && ((HttpDataSource.InvalidResponseCodeException) cause).responseCode == 401) unauthorized = true; cause = cause.getCause(); }
        if (unauthorized) { api.clearSession(); showError("配对已失效，请返回片库重新配对。", true); return; }
        if (recoveries++ < 2) {
            boolean audioError = error.errorCode >= 5000 && error.errorCode < 6000;
            if (error instanceof ExoPlaybackException) { androidx.media3.common.Format format = ((ExoPlaybackException) error).rendererFormat; audioError |= format != null && format.sampleMimeType != null && format.sampleMimeType.startsWith("audio/"); }
            if (!hls && audioError) { quality = 1; videoMode = "copy"; forceCompatible = true; open(frozen, wantPlaying); return; }
            if (!hls) { quality = 0; forceCompatible = true; open(frozen, wantPlaying); return; }
            if (recoveries == 1) { open(frozen, wantPlaying); return; }
        }
        showError("播放遇到问题，请检查电脑服务和网络，；原画播放需要设备支持源视频编码。\n" + error.getErrorCodeName(), false);
    }
    private void showError(String error, boolean auth) {
        generation++; expired = true; spinner.setVisibility(View.GONE); loading = false; ready = false;
        if (player != null) { internalChange = true; player.stop(); internalChange = false; }
        String failedSession = sessionId; sessionId = ""; submit(() -> closeSession(failedSession));
        errorText.setText(error); errorPanel.setVisibility(View.VISIBLE); controls.setVisibility(View.GONE); errorPanel.getChildAt(1).requestFocus();
        LinearLayout actions = (LinearLayout) errorPanel.getChildAt(1); actions.getChildAt(0).setVisibility(auth ? View.GONE : View.VISIBLE); actions.getChildAt(1).setVisibility(auth || info == null ? View.GONE : View.VISIBLE); actions.getChildAt(auth ? 2 : 0).requestFocus();
        if (auth) { controls.setVisibility(View.GONE); Toast.makeText(this, "请返回片库重新连接", Toast.LENGTH_LONG).show(); }
    }
    private static String message(Exception error) { return error.getMessage() == null ? "无法连接电脑服务，请检查地址和网络。" : error.getMessage(); }
    private void touchControls() { lastInteraction = android.os.SystemClock.elapsedRealtime(); controls.setVisibility(View.VISIBLE); }
    private void updateControls() {
        if (playButton == null) return;
        playButton.setText(wantPlaying ? "暂停" : "播放");
        double p = PlaybackMath.finite(pendingSeek) ? pendingSeek : position();
        if (!dragging) { seek.setProgress(duration > 0 ? (int) Math.round(p / duration * 10000) : 0); clock.setText(time(p) + " / " + time(duration)); }
        getWindow().setFlags(wantPlaying ? WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON : 0, WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }
    private final Runnable tick = new Runnable() { @Override public void run() {
        if (destroyed) return;
        if (!stopped) {
            long now = android.os.SystemClock.elapsedRealtime(); updateControls();
            if (wantPlaying && ready && now - lastInteraction > 5500 && !dragging && errorPanel.getVisibility() != View.VISIBLE) controls.setVisibility(View.GONE);
            if (!wantPlaying && ready && hls && !expired && pausedAt > 0 && now - pausedAt > 8000) expirePaused();
            if (ready && now - lastSave > 10000) { lastSave = now; saveProgress(); }
        }
        main.postDelayed(this, 500);
    }};
    private void expirePaused() {
        frozen = position(); expired = true; ready = false; generation++; String old = sessionId; sessionId = "";
        internalChange = true; player.stop(); internalChange = false; submit(() -> closeSession(old));
    }
    private void saveProgress() {
        if (item == null || duration <= 0) return;
        final String mediaId = id; final double p = Math.min(duration, position()), d = duration;
        submit(() -> { try { api.post("/api/progress", new JSONObject().put("id", mediaId).put("position", p).put("duration", d)); } catch (Exception ignored) {} });
    }
    private void next(int direction, boolean automatic) {
        if (queue == null || queue.length() == 0) return;
        int current = -1; for (int i = 0; i < queue.length(); i++) if (id.equals(queue.optJSONObject(i).optString("id"))) current = i;
        int target = current + direction;
        if (automatic && order == 1) { open(0, true); return; }
        if (order == 3 && queue.length() > 1) { do { target = random.nextInt(queue.length()); } while (target == current); }
        else if (order == 2) target = (target + queue.length()) % queue.length();
        if (target < 0 || target >= queue.length()) { if (automatic) { wantPlaying = false; expirePaused(); touchControls(); updateControls(); } else Toast.makeText(this, direction < 0 ? "已经是第一集" : "已经是最后一集", Toast.LENGTH_SHORT).show(); return; }
        selectItem(queue.optJSONObject(target));
    }
    private void selectItem(JSONObject selected) {
        if (selected == null) return; saveProgress(); String old = sessionId; sessionId = ""; ++generation; submit(() -> closeSession(old));
        internalChange = true; player.stop(); internalChange = false;
        id = selected.optString("id"); item = null; info = null; frozen = 0; offset = 0; subtitleIndex = -1; audioIndex = -1; forceCompatible = false; quality = 0; recoveries = 0; restoredPosition = 0; wantPlaying = true; ready = false; rememberedTracks = null;
        player.setTrackSelectionParameters(TrackSelectionParameters.DEFAULT_WITHOUT_CONTEXT);
        subButton.setText("字幕"); title.setText(selected.optString("title")); loadMetadata(id);
    }
    private void showQueue() { String[] names = new String[queue.length()]; int selected = 0; for (int i = 0; i < names.length; i++) { JSONObject v = queue.optJSONObject(i); names[i] = v.optString("title", v.optString("name")); if (id.equals(v.optString("id"))) selected = i; } new AlertDialog.Builder(this).setTitle("播放列表").setSingleChoiceItems(names, selected, (d, which) -> { d.dismiss(); selectItem(queue.optJSONObject(which)); }).setNegativeButton("关闭", null).show(); }
    private String rateLabel() { return String.format(Locale.US, "%s ×", rate == (int) rate ? String.format(Locale.US, "%.1f", rate) : String.valueOf(rate)); }
    private boolean validRate(double value) { for (double r : RATES) if (Math.abs(r - value) < .001) return true; return false; }
    private void showRates() {
        String[] names = new String[RATES.length]; int chosen = 2; for (int i = 0; i < names.length; i++) { names[i] = RATES[i] + " ×"; if (Math.abs(rate - RATES[i]) < .001) chosen = i; }
        new AlertDialog.Builder(this).setTitle("播放速度").setSingleChoiceItems(names, chosen, (d, which) -> { d.dismiss(); double at = position(); rate = RATES[which]; prefs.edit().putFloat("rate", (float) rate).apply(); speedButton.setText(rateLabel()); if (info == null) return; if (hls || expired) open(at, wantPlaying); else player.setPlaybackParameters(new PlaybackParameters((float) rate)); }).setNegativeButton("关闭", null).show();
    }
    private String trackLabel(JSONObject track) { String language = track.optString("language", ""); if (language.equals("null")) language = ""; String name = track.optString("title", ""); if (name.equals("null")) name = ""; return (name.isEmpty() ? "轨道 " + track.optInt("index") : name) + (language.isEmpty() ? "" : " · " + language) + " · " + track.optString("codec", "").toUpperCase(Locale.ROOT); }
    private void showAudio() {
        if (!hls && ready) { showNativeTracks(C.TRACK_TYPE_AUDIO); return; }
        JSONArray tracks = info == null ? null : info.optJSONArray("audios"); if (tracks == null || tracks.length() == 0) { Toast.makeText(this, "源文件没有可选音轨", Toast.LENGTH_SHORT).show(); return; }
        String[] names = new String[tracks.length()]; int selected = 0; for (int i = 0; i < names.length; i++) { JSONObject t = tracks.optJSONObject(i); names[i] = trackLabel(t) + " · " + t.optInt("channels") + "声道"; if (t.optInt("index") == audioIndex) selected = i; }
        new AlertDialog.Builder(this).setTitle("选择音轨 · 兼容输出 AAC 双声道").setSingleChoiceItems(names, selected, (d, which) -> { d.dismiss(); double at = position(); audioIndex = tracks.optJSONObject(which).optInt("index"); forceCompatible = true; open(at, wantPlaying); }).setNegativeButton("关闭", null).show();
    }
    private void showSubtitles() {
        if (!hls && ready) { showNativeTracks(C.TRACK_TYPE_TEXT); return; }
        JSONArray tracks = info == null ? null : info.optJSONArray("subtitles"); if (tracks == null) tracks = new JSONArray(); final JSONArray subtitles = tracks;
        String[] names = new String[tracks.length() + 1]; names[0] = "关闭字幕"; int selected = 0;
        for (int i = 0; i < tracks.length(); i++) { JSONObject t = tracks.optJSONObject(i); names[i + 1] = trackLabel(t) + (t.optBoolean("supported") ? "" : "（图形字幕暂不支持）"); if (t.optInt("index") == subtitleIndex) selected = i + 1; }
        new AlertDialog.Builder(this).setTitle("字幕").setSingleChoiceItems(names, selected, (d, which) -> { if (which > 0 && !subtitles.optJSONObject(which - 1).optBoolean("supported")) { Toast.makeText(this, "这条字幕为图形字幕，当前不能转换成文本字幕", Toast.LENGTH_LONG).show(); return; } d.dismiss(); double at = position(); subtitleIndex = which == 0 ? -1 : subtitles.optJSONObject(which - 1).optInt("index"); subButton.setText(subtitleIndex < 0 ? "字幕" : "字幕 · 开"); open(at, wantPlaying); }).setNegativeButton("关闭", null).show();
    }

    private void showNativeTracks(int type) {
        if (player == null) return;
        ArrayList<TrackGroup> groups = new ArrayList<>(); ArrayList<Integer> indices = new ArrayList<>(); ArrayList<String> labels = new ArrayList<>(); int selected = -1;
        if (type == C.TRACK_TYPE_TEXT) { groups.add(null); indices.add(-1); labels.add("关闭字幕"); selected = 0; }
        for (Tracks.Group group : player.getCurrentTracks().getGroups()) {
            if (group.getType() != type) continue;
            for (int i = 0; i < group.length; i++) {
                if (!group.isTrackSupported(i)) continue;
                androidx.media3.common.Format f = group.getTrackFormat(i);
                String name = f.label == null || f.label.isEmpty() ? "轨道 " + (labels.size() + 1) : f.label;
                if (f.language != null) name += " · " + f.language;
                if (f.sampleMimeType != null) name += " · " + f.sampleMimeType.replace("audio/", "").replace("application/", "");
                if (f.channelCount > 0) name += " · " + f.channelCount + "声道";
                if (group.isTrackSelected(i)) selected = labels.size();
                labels.add(name); groups.add(group.getMediaTrackGroup()); indices.add(i);
            }
        }
        if (labels.isEmpty() || type == C.TRACK_TYPE_TEXT && labels.size() == 1) { Toast.makeText(this, type == C.TRACK_TYPE_AUDIO ? "电视未报告可选原生音轨，可切换原画兼容模式选择服务端音轨" : "没有可用的内嵌字幕，可切换原画兼容模式查看可提取字幕", Toast.LENGTH_LONG).show(); return; }
        new AlertDialog.Builder(this).setTitle(type == C.TRACK_TYPE_AUDIO ? "原生音轨 · 输出取决于电视和音响能力" : "内嵌字幕").setSingleChoiceItems(labels.toArray(new String[0]), selected, (d, which) -> {
            d.dismiss(); TrackSelectionParameters.Builder selection = player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(type);
            if (groups.get(which) == null) selection.setTrackTypeDisabled(type, true); else selection.setTrackTypeDisabled(type, false).setOverrideForType(new TrackSelectionOverride(groups.get(which), indices.get(which)));
            player.setTrackSelectionParameters(selection.build()); rememberedTracks = player.getTrackSelectionParameters();
            if (type == C.TRACK_TYPE_TEXT) subButton.setText(groups.get(which) == null ? "字幕" : "字幕 · 开");
        }).setNegativeButton("关闭", null).show();
    }
    private void showOrder() { new AlertDialog.Builder(this).setTitle("播放顺序").setSingleChoiceItems(ORDERS, order, (d, which) -> { d.dismiss(); order = which; prefs.edit().putInt("order", order).apply(); orderButton.setText(ORDERS[order]); }).setNegativeButton("关闭", null).show(); }
    private void showAspect() { String[] labels = {"适应屏幕", "填满屏幕（可能裁切）", "拉伸至全屏"}; new AlertDialog.Builder(this).setTitle("画面比例").setSingleChoiceItems(labels, aspect, (d, which) -> { d.dismiss(); aspect = which; surface.setResizeMode(new int[]{AspectRatioFrameLayout.RESIZE_MODE_FIT, AspectRatioFrameLayout.RESIZE_MODE_ZOOM, AspectRatioFrameLayout.RESIZE_MODE_FILL}[which]); aspectButton.setText("画面 · " + new String[]{"适应", "填满", "拉伸"}[which]); }).setNegativeButton("关闭", null).show(); }
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (errorPanel != null && errorPanel.getVisibility() == View.VISIBLE) return super.dispatchKeyEvent(event);
        int code = event.getKeyCode();
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            if (code == KeyEvent.KEYCODE_MEDIA_NEXT || code == KeyEvent.KEYCODE_MEDIA_PREVIOUS) { if (event.getRepeatCount() == 0) next(code == KeyEvent.KEYCODE_MEDIA_NEXT ? 1 : -1, false); return true; }
            if (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == KeyEvent.KEYCODE_MEDIA_PLAY || code == KeyEvent.KEYCODE_MEDIA_PAUSE) { if (event.getRepeatCount() == 0 && (code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == KeyEvent.KEYCODE_MEDIA_PLAY && !wantPlaying || code == KeyEvent.KEYCODE_MEDIA_PAUSE && wantPlaying)) togglePlayback(); return true; }
            if (code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD || code == KeyEvent.KEYCODE_MEDIA_REWIND || controls.getVisibility() != View.VISIBLE && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) { double at = PlaybackMath.finite(pendingSeek) ? pendingSeek : position(); scheduleSeek(at + (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_MEDIA_REWIND ? -10 : 10)); touchControls(); seek.requestFocus(); return true; }
            if (code == KeyEvent.KEYCODE_MENU) { touchControls(); showQueue(); return true; }
            if (controls.getVisibility() != View.VISIBLE && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER || code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN)) { touchControls(); playButton.requestFocus(); return true; }
            if (code >= KeyEvent.KEYCODE_DPAD_UP && code <= KeyEvent.KEYCODE_DPAD_CENTER) lastInteraction = android.os.SystemClock.elapsedRealtime();
        }
        return super.dispatchKeyEvent(event);
    }
    @Override public void onBackPressed() { if (errorPanel.getVisibility() != View.VISIBLE && controls.getVisibility() == View.VISIBLE) { controls.setVisibility(View.GONE); return; } finish(); }
    @Override protected void onStart() { super.onStart(); boolean wasStopped = stopped; stopped = false; if (wasStopped && info != null) { createPlayer(); open(frozen, false); } else if (wasStopped && id != null && id.matches("[a-f0-9]{24}") && api.hasServer()) { createPlayer(); loadMetadata(id); } }
    @Override protected void onStop() {
        frozen = position(); saveProgress(); stopped = true; generation++; expired = true; wantPlaying = false; ready = false; String old = sessionId; sessionId = "";
        submit(() -> { closeSession(old); java.util.List<String> pending; synchronized (unclaimedSessions) { pending = new ArrayList<>(unclaimedSessions); } for (String session : pending) closeSession(session); });
        if (mediaSession != null) { mediaSession.release(); mediaSession = null; }
        if (player != null) { rememberedTracks = player.getTrackSelectionParameters(); surface.setPlayer(null); player.release(); player = null; }
        super.onStop();
    }
    @Override protected void onSaveInstanceState(Bundle out) { out.putString("id", id); out.putDouble("position", position()); out.putBoolean("playing", wantPlaying); super.onSaveInstanceState(out); }
    @Override protected void onDestroy() { destroyed = true; generation++; main.removeCallbacksAndMessages(null); io.shutdown(); super.onDestroy(); }
    private String time(double value) { long s = Math.max(0, (long) value); return s >= 3600 ? String.format(Locale.US, "%d:%02d:%02d", s / 3600, s / 60 % 60, s % 60) : String.format(Locale.US, "%02d:%02d", s / 60, s % 60); }
}
