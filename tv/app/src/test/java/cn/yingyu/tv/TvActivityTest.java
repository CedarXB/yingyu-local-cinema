package cn.yingyu.tv;

import static org.junit.Assert.*;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Context;
import android.content.Intent;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.annotation.GraphicsMode;
import org.robolectric.annotation.LooperMode;
import org.robolectric.shadows.ShadowAlertDialog;
import org.robolectric.shadows.ShadowDialog;
import org.robolectric.util.ReflectionHelpers;

/** Startup/focus smoke tests: no network service, emulator or media decoder is required. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = 28, qualifiers = "w960dp-h540dp-land-television-mdpi")
@GraphicsMode(GraphicsMode.Mode.LEGACY)
@LooperMode(LooperMode.Mode.PAUSED)
public class TvActivityTest {
    private ActivityController<? extends Activity> controller;

    @Before public void clearConnection() {
        Context app = RuntimeEnvironment.getApplication();
        app.getSharedPreferences("yingyu_connection", Context.MODE_PRIVATE).edit().clear().commit();
        app.getSharedPreferences("yingyu_player", Context.MODE_PRIVATE).edit().clear().commit();
    }

    @After public void stopActivity() {
        if (controller != null) {
            controller.pause().stop().destroy();
            controller = null;
        }
        shadowOf(Looper.getMainLooper()).idle();
    }

    @Test public void firstLaunchOpensConnectionDialogWithRemoteFocusableActions() {
        startMain();
        Dialog dialog = latestDialog();
        View decor = dialog.getWindow().getDecorView();
        assertNotNull(text(decor, "连接你的影院"));
        View discover = text(decor, "自动发现电脑");
        View connect = text(decor, "保存并连接");
        assertTrue(discover.isFocusable());
        assertTrue(connect.isFocusable());
        assertTrue(discover.requestFocus());
        assertTrue(discover.hasFocus());
        assertTrue(connect.requestFocus());
        assertTrue(connect.hasFocus());
        assertEquals(2, views(decor, EditText.class).size());
    }

    @Test public void invalidConnectionInputRemainsInDialogAndReturnsFocusToAddress() {
        startMain();
        Dialog dialog = latestDialog();
        View decor = dialog.getWindow().getDecorView();
        assertTrue(text(decor, "保存并连接").performClick());
        assertTrue(dialog.isShowing());
        assertNotNull(text(decor, "请输入电脑服务地址，或使用自动发现。"));
        assertTrue(views(decor, EditText.class).get(0).hasFocus());
    }

    @Test @Config(sdk = 26)
    public void android8FirstLaunchKeepsConnectionControlsFocusable() {
        assertEquals(26, android.os.Build.VERSION.SDK_INT);
        startMain();
        View decor = latestDialog().getWindow().getDecorView();
        assertNotNull(text(decor, "连接你的影院"));
        View discover = text(decor, "自动发现电脑");
        View connect = text(decor, "保存并连接");
        assertTrue(discover.isFocusable());
        assertTrue(connect.requestFocus());
        assertTrue(connect.hasFocus());
        assertTrue(text(decor, "关闭").isFocusable());
    }

    @Test public void libraryNavigationSearchAndSortStayReachableWithoutTouch() {
        MainActivity activity = startMain();
        closeConnectionDialog();
        View decor = activity.getWindow().getDecorView();
        View recent = clickableAncestor(text(decor, "最近观看"));
        View folders = clickableAncestor(text(decor, "文件夹"));
        assertTrue(recent.isFocusable());
        assertTrue(folders.isFocusable());
        assertTrue(recent.requestFocus());
        assertTrue(recent.performClick());
        assertTrue(recent.isActivated());
        closeConnectionDialog();
        assertTrue(folders.requestFocus());
        assertTrue(folders.performClick());
        assertTrue(folders.isActivated());
        closeConnectionDialog();
        EditText search = views(decor, EditText.class).get(0);
        assertTrue(search.isFocusable());
        assertTrue(search.requestFocus());
        assertTrue(text(decor, "搜索").isFocusable());
        View sort = text(decor, "名称排序 ▾");
        assertTrue(sort.isFocusable());
        assertTrue(sort.requestFocus());
        assertTrue(sort.performClick());
        AlertDialog picker = ShadowAlertDialog.getLatestAlertDialog();
        assertTrue(picker.isShowing());
        assertEquals(3, picker.getListView().getCount());
        picker.getListView().performItemClick(picker.getListView().getChildAt(1), 1, 1);
        assertNotNull(text(decor, "最近更新 ▾"));
    }

    @Test public void invalidPlaybackIdOffersFocusedReturnAndStopsSafelyWithoutExoPlayer() {
        Intent intent = new Intent(RuntimeEnvironment.getApplication(), PlaybackActivity.class).putExtra("id", "invalid-id");
        ActivityController<PlaybackActivity> playerController = Robolectric.buildActivity(PlaybackActivity.class, intent).setup();
        controller = playerController;
        PlaybackActivity activity = playerController.get();
        shadowOf(Looper.getMainLooper()).idle();
        View decor = activity.getWindow().getDecorView();
        assertNotNull(text(decor, "视频地址无效，请返回片库重新选择。"));
        assertNull("Invalid input must not create a real media engine", ReflectionHelpers.getField(activity, "player"));
        View back = text(decor, "返回片库");
        assertTrue(back.isFocusable());
        assertTrue(back.requestFocus());
        assertTrue(back.hasFocus());
        assertTrue(back.performClick());
        assertTrue(activity.isFinishing());
        playerController.pause().stop().destroy();
        controller = null;
        shadowOf(Looper.getMainLooper()).idle();
    }

    @Test public void libraryRecreationRestoresSearchAndSelectedSection() {
        ActivityController<MainActivity> main = Robolectric.buildActivity(MainActivity.class).setup();
        controller = main;
        shadowOf(Looper.getMainLooper()).idle();
        closeConnectionDialog();
        View initial = main.get().getWindow().getDecorView();
        clickableAncestor(text(initial, "文件夹")).performClick();
        closeConnectionDialog();
        views(initial, EditText.class).get(0).setText("地球");
        text(initial, "搜索").performClick();
        closeConnectionDialog();

        main.recreate();
        shadowOf(Looper.getMainLooper()).idle();
        closeConnectionDialog();
        View restored = main.get().getWindow().getDecorView();
        assertEquals("地球", views(restored, EditText.class).get(0).getText().toString());
        assertTrue(clickableAncestor(text(restored, "文件夹")).isActivated());
        assertTrue(views(restored, EditText.class).get(0).requestFocus());
    }

    @Test public void validPlaybackConstructsAndReleasesPlayerAcrossStopStartWithoutDecoding() throws Exception {
        // The isolated server rejects metadata, so no real media or user progress is accessed.
        try (RejectingMetadataServer server = new RejectingMetadataServer()) {
            Context app = RuntimeEnvironment.getApplication();
            new ApiClient(app).setServer(server.url());
            Intent intent = new Intent(app, PlaybackActivity.class)
                    .putExtra("id", "aaaaaaaaaaaaaaaaaaaaaaaa");
            ActivityController<PlaybackActivity> playback = Robolectric.buildActivity(PlaybackActivity.class, intent).setup();
            controller = playback;
            PlaybackActivity activity = playback.get();
            shadowOf(Looper.getMainLooper()).idle();
            Object firstPlayer = ReflectionHelpers.getField(activity, "player");
            assertNotNull("Valid startup should construct ExoPlayer", firstPlayer);
            assertNotNull("Valid startup should construct MediaSession", ReflectionHelpers.getField(activity, "mediaSession"));

            playback.pause().stop();
            assertNull("Stopping must release the owned player", ReflectionHelpers.getField(activity, "player"));
            assertNull("Stopping must release the media session", ReflectionHelpers.getField(activity, "mediaSession"));

            playback.start().resume().visible();
            shadowOf(Looper.getMainLooper()).idle();
            Object restartedPlayer = ReflectionHelpers.getField(activity, "player");
            assertNotNull(restartedPlayer);
            assertNotSame("Returning from background needs a fresh player", firstPlayer, restartedPlayer);
            assertNotNull(ReflectionHelpers.getField(activity, "mediaSession"));
            playback.pause().stop().destroy();
            controller = null;
            shadowOf(Looper.getMainLooper()).idle();
            assertNull(ReflectionHelpers.getField(activity, "player"));
            assertNull(ReflectionHelpers.getField(activity, "mediaSession"));
            assertTrue("Metadata failure must never save user progress or start a stream",
                    server.requests.stream().noneMatch(request -> request.startsWith("POST ")));
        }
    }

    private MainActivity startMain() {
        ActivityController<MainActivity> main = Robolectric.buildActivity(MainActivity.class).setup();
        controller = main;
        shadowOf(Looper.getMainLooper()).idle();
        return main.get();
    }

    private Dialog latestDialog() {
        Dialog dialog = ShadowDialog.getLatestDialog();
        assertNotNull("First-launch connection dialog should be shown", dialog);
        assertTrue(dialog.isShowing());
        return dialog;
    }

    private void closeConnectionDialog() {
        Dialog dialog = latestDialog();
        assertTrue(text(dialog.getWindow().getDecorView(), "关闭").performClick());
        assertFalse(dialog.isShowing());
        shadowOf(Looper.getMainLooper()).idle();
    }

    private static TextView text(View root, String value) {
        for (TextView view : views(root, TextView.class)) {
            if (view.getText().toString().equals(value)) return view;
        }
        fail("Missing visible UI text: " + value);
        return null;
    }

    private static View clickableAncestor(View view) {
        while (view != null && !view.isClickable() && view.getParent() instanceof View) view = (View) view.getParent();
        assertNotNull(view);
        assertTrue(view.isClickable());
        return view;
    }

    private static <T extends View> List<T> views(View root, Class<T> type) {
        List<T> found = new ArrayList<>();
        if (root.getVisibility() != View.VISIBLE) return found;
        if (type.isInstance(root)) found.add(type.cast(root));
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int i = 0; i < group.getChildCount(); i++) found.addAll(views(group.getChildAt(i), type));
        }
        return found;
    }

    private static final class RejectingMetadataServer implements AutoCloseable {
        private final ServerSocket socket;
        private final Thread worker;
        final List<String> requests = new CopyOnWriteArrayList<>();

        RejectingMetadataServer() throws Exception {
            socket = new ServerSocket(0, 4, InetAddress.getByName("127.0.0.1"));
            worker = new Thread(() -> {
                while (!socket.isClosed()) {
                    try (Socket client = socket.accept()) {
                        client.setSoTimeout(2000);
                        BufferedReader reader = new BufferedReader(new InputStreamReader(client.getInputStream(), StandardCharsets.US_ASCII));
                        String request = reader.readLine();
                        if (request != null) requests.add(request);
                        String header;
                        while ((header = reader.readLine()) != null && !header.isEmpty()) { }
                        byte[] body = "{\"error\":\"Isolated test: media intentionally unavailable\"}".getBytes(StandardCharsets.UTF_8);
                        String headers = "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " + body.length + "\r\n\r\n";
                        client.getOutputStream().write(headers.getBytes(StandardCharsets.US_ASCII));
                        client.getOutputStream().write(body);
                    } catch (java.io.IOException ignored) { }
                }
            }, "yingyu-isolated-metadata-test");
            worker.setDaemon(true);
            worker.start();
        }

        String url() { return "http://127.0.0.1:" + socket.getLocalPort(); }
        @Override public void close() throws Exception {
            socket.close();
            worker.join(2500);
        }
    }
}
