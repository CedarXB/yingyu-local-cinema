package cn.yingyu.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Dialog;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputType;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Remote-first native TV library, sharing the local server's paired session. */
public class MainActivity extends Activity {
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private ApiClient api;
    private volatile boolean destroyed;
    private boolean refreshAfterPlayback;
    private boolean authenticated;
    private volatile int requestVersion;
    private String section = "library", directory = "", query = "", sort = "name";
    private String focusedKey = "";
    private int page = 1;
    private LinearLayout libraryNav, recentNav, folderNav, content, nav;
    private TextView connection, heading, summary, breadcrumbs, sortButton, pageLabel, previous, next;
    private EditText search;
    private ScrollView scroll;
    private FrameLayout contentHost;
    private Dialog connectionDialog;
    private Dialog deviceDialog;
    private TextView dialogStatus;
    private int connectionAttempt;
    private final List<View> focusTargets = new ArrayList<>();

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        api = new ApiClient(this);
        if (state != null) {
            section = state.getString("section", "library");
            directory = state.getString("directory", "");
            query = state.getString("query", "");
            sort = state.getString("sort", "name");
            focusedKey = state.getString("focus", "");
            page = state.getInt("page", 1);
        }
        buildShell();
        if (api.hasServer()) connectAndLoad(state != null);
        else { showWelcome(); ui.post(() -> showConnection()); }
    }

    @Override protected void onResume() {
        super.onResume();
        if (refreshAfterPlayback) {
            refreshAfterPlayback = false;
            connectAndLoad(true);
        }
    }

    @Override protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putString("section", section); state.putString("directory", directory);
        state.putString("query", query); state.putString("sort", sort);
        state.putString("focus", focusedKey); state.putInt("page", page);
    }

    @Override protected void onDestroy() {
        destroyed = true;
        requestVersion++;
        connectionAttempt++;
        ui.removeCallbacksAndMessages(null);
        io.shutdownNow();
        if (connectionDialog != null) connectionDialog.dismiss();
        if (deviceDialog != null) deviceDialog.dismiss();
        super.onDestroy();
    }

    private int dp(float n) { return TvStyle.dp(this, n); }
    private LinearLayout column() { LinearLayout v = new LinearLayout(this); v.setOrientation(LinearLayout.VERTICAL); return v; }
    private LinearLayout row() { LinearLayout v = new LinearLayout(this); v.setGravity(Gravity.CENTER_VERTICAL); return v; }
    private TextView label(String value, float size, int color) { return TvStyle.text(this, value, size, color); }
    private LinearLayout.LayoutParams lp(int width, int height) { return new LinearLayout.LayoutParams(width, height); }
    private void post(Runnable task) { ui.post(() -> { if (!destroyed && !isFinishing()) task.run(); }); }

    private void buildShell() {
        LinearLayout root = column();
        root.setBackgroundColor(TvStyle.BACKGROUND);
        root.setPadding(dp(24), dp(17), dp(24), dp(18));
        setContentView(root);

        LinearLayout top = row();
        LinearLayout brand = row();
        FrameLayout mark = new FrameLayout(this);
        mark.setBackground(TvStyle.rounded(TvStyle.MINT, Color.TRANSPARENT, 9, this));
        TvStyle.IconView markIcon = new TvStyle.IconView(this, "film", TvStyle.DARK);
        FrameLayout.LayoutParams markParams = new FrameLayout.LayoutParams(dp(23), dp(23), Gravity.CENTER);
        mark.addView(markIcon, markParams);
        brand.addView(mark, lp(dp(36), dp(36)));
        LinearLayout brandWords = column();
        brandWords.setPadding(dp(11), 0, 0, 0);
        TextView name = label("映屿", 23, TvStyle.TEXT);
        name.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        brandWords.addView(name);
        TextView sub = label("YINGYU CINEMA", 7, TvStyle.MUTED);
        sub.setLetterSpacing(.23f);
        LinearLayout.LayoutParams subParams = lp(-2, -2); subParams.topMargin = dp(4);
        brandWords.addView(sub, subParams);
        brand.addView(brandWords);
        top.addView(brand, new LinearLayout.LayoutParams(0, -2, 1));
        connection = TvStyle.button(this, "○  尚未连接", false);
        connection.setTextSize(11);
        connection.setOnClickListener(v -> showConnection());
        top.addView(connection, lp(-2, dp(36)));
        TextView tv = label("TV", 10, TvStyle.MUTED);
        LinearLayout.LayoutParams tvParams = lp(-2, -2); tvParams.leftMargin = dp(15);
        top.addView(tv, tvParams);
        root.addView(top, lp(-1, dp(47)));

        LinearLayout body = row(); body.setGravity(Gravity.TOP);
        LinearLayout.LayoutParams bodyParams = lp(-1, 0); bodyParams.weight = 1; bodyParams.topMargin = dp(16);
        root.addView(body, bodyParams);

        nav = column(); nav.setPadding(0, dp(11), dp(17), 0);
        TextView menuTitle = label("我的影院", 10, TvStyle.MUTED);
        menuTitle.setLetterSpacing(.12f); menuTitle.setPadding(dp(14), 0, 0, dp(17));
        nav.addView(menuTitle);
        libraryNav = addNav("film", "全部视频", "library");
        recentNav = addNav("clock", "最近观看", "recent");
        folderNav = addNav("folder", "文件夹", "folders");
        View spacer = new View(this); nav.addView(spacer, new LinearLayout.LayoutParams(1, 0, 1));
        TextView serverHint = label("电脑珍藏，大屏放映。\n与电脑连接同一局域网", 10, TvStyle.MUTED);
        serverHint.setLineSpacing(dp(5), 1); serverHint.setPadding(dp(14), 0, dp(7), dp(16));
        nav.addView(serverHint);
        LinearLayout settings = TvStyle.nav(this, "settings", "连接设置");
        settings.setContentDescription("连接设置，配置电脑地址和配对码");
        settings.setOnClickListener(v -> showConnection());
        nav.addView(settings, lp(-1, dp(46)));
        body.addView(nav, lp(dp(160), -1));

        LinearLayout main = column();
        main.setPadding(dp(15), 0, dp(2), 0);
        body.addView(main, new LinearLayout.LayoutParams(0, -1, 1));
        LinearLayout titleRow = row();
        LinearLayout titles = column();
        heading = label("全部视频", 24, TvStyle.TEXT);
        heading.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        titles.addView(heading);
        summary = label("你的私人放映室", 10, TvStyle.MUTED);
        LinearLayout.LayoutParams summaryParams = lp(-1, -2); summaryParams.topMargin = dp(7);
        titles.addView(summary, summaryParams);
        titleRow.addView(titles, new LinearLayout.LayoutParams(0, -2, 1));
        TextView refresh = TvStyle.button(this, "刷新", false);
        refresh.setOnClickListener(v -> refreshIndex());
        titleRow.addView(refresh, lp(-2, dp(36)));
        main.addView(titleRow, lp(-1, dp(61)));

        LinearLayout tools = row();
        search = new EditText(this);
        search.setText(query); search.setSingleLine(true); search.setTextSize(12);
        search.setTextColor(TvStyle.TEXT); search.setHintTextColor(TvStyle.MUTED);
        search.setHint("搜索影片、剧集或文件名");
        search.setPadding(dp(14), 0, dp(14), 0);
        search.setBackground(TvStyle.focusBackground(this, false));
        search.setSelectAllOnFocus(true);
        search.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        search.setInputType(InputType.TYPE_CLASS_TEXT);
        search.setOnEditorActionListener((v, action, event) -> {
            if (action == EditorInfo.IME_ACTION_SEARCH || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER)) {
                searchNow(); return true;
            }
            return false;
        });
        tools.addView(search, new LinearLayout.LayoutParams(0, dp(39), 1));
        TextView searchButton = TvStyle.button(this, "搜索", false);
        searchButton.setOnClickListener(v -> searchNow());
        LinearLayout.LayoutParams searchParams = lp(-2, dp(39)); searchParams.leftMargin = dp(8);
        tools.addView(searchButton, searchParams);
        sortButton = TvStyle.button(this, sortName() + " ▾", false);
        sortButton.setOnClickListener(v -> chooseSort());
        LinearLayout.LayoutParams sortParams = lp(-2, dp(39)); sortParams.leftMargin = dp(8);
        tools.addView(sortButton, sortParams);
        main.addView(tools, lp(-1, -2));

        breadcrumbs = TvStyle.button(this, "视频库", false);
        breadcrumbs.setTextSize(10); breadcrumbs.setGravity(Gravity.CENTER_VERTICAL);
        breadcrumbs.setPadding(dp(9), 0, dp(9), 0);
        breadcrumbs.setOnClickListener(v -> goUp());
        LinearLayout.LayoutParams breadParams = lp(-1, dp(30)); breadParams.topMargin = dp(8); breadParams.bottomMargin = dp(6);
        main.addView(breadcrumbs, breadParams);
        contentHost = new FrameLayout(this);
        main.addView(contentHost, new LinearLayout.LayoutParams(-1, 0, 1));
        scroll = new ScrollView(this);
        scroll.setFillViewport(true); scroll.setClipChildren(false); scroll.setClipToPadding(false);
        scroll.setPadding(dp(5), dp(5), dp(5), dp(12));
        scroll.setVerticalScrollBarEnabled(false);
        content = column(); content.setClipChildren(false); content.setClipToPadding(false);
        scroll.addView(content, new ScrollView.LayoutParams(-1, -2));
        contentHost.addView(scroll, new FrameLayout.LayoutParams(-1, -1));

        LinearLayout footer = row(); footer.setPadding(dp(5), dp(7), dp(5), 0);
        previous = TvStyle.button(this, "‹ 上一页", false);
        previous.setTextSize(11); previous.setOnClickListener(v -> { if (page > 1) { page--; focusedKey = ""; loadLibrary(true); } });
        next = TvStyle.button(this, "下一页 ›", false);
        next.setTextSize(11); next.setOnClickListener(v -> { page++; focusedKey = ""; loadLibrary(true); });
        pageLabel = label("", 10, TvStyle.MUTED); pageLabel.setGravity(Gravity.CENTER);
        footer.addView(previous, lp(-2, dp(34)));
        footer.addView(pageLabel, new LinearLayout.LayoutParams(0, -2, 1));
        footer.addView(next, lp(-2, dp(34)));
        main.addView(footer, lp(-1, dp(43)));
        updateNavigation(); updatePagination(0);
    }

    private LinearLayout addNav(String icon, String title, String key) {
        LinearLayout item = TvStyle.nav(this, icon, title);
        item.setOnClickListener(v -> {
            section = key; directory = ""; query = ""; page = 1; focusedKey = "";
            search.setText(""); updateNavigation(); loadLibrary(true);
        });
        LinearLayout.LayoutParams params = lp(-1, dp(48)); params.bottomMargin = dp(9);
        nav.addView(item, params);
        return item;
    }

    private void updateNavigation() {
        libraryNav.setActivated("library".equals(section));
        recentNav.setActivated("recent".equals(section));
        folderNav.setActivated("folders".equals(section));
        heading.setText("recent".equals(section) ? "最近观看" : "folders".equals(section) ? "文件夹" : "全部视频");
        String path = directory.isEmpty() ? "视频库" : "视频库 / " + directory.replace("/", " / ");
        breadcrumbs.setText(directory.isEmpty() ? path : "‹  " + path);
        breadcrumbs.setEnabled(!directory.isEmpty());
    }

    private void connectAndLoad(boolean restoreFocus) {
        if (!api.hasServer()) { showWelcome(); showConnection(); return; }
        final int version = ++requestVersion;
        showBusy();
        connection.setText("◌  正在连接");
        io.execute(() -> {
            if (destroyed || version != requestVersion) return;
            try {
                JSONObject state = api.get("/api/state");
                post(() -> {
                    if (version != requestVersion) return;
                    authenticated = state.optBoolean("authenticated");
                    if (!authenticated) {
                        connection.setText("○  需要配对");
                        showNotice("连接你的私人影院", "请输入电脑页面「手机访问」中显示的六位配对码。", "输入配对码", this::showConnection);
                        showConnection();
                    } else {
                        connection.setText("●  已连接 · " + hostLabel());
                        JSONObject scan = state.optJSONObject("scan");
                        if (scan != null && !scan.optString("error").isEmpty()) summary.setText(scan.optString("error"));
                        loadLibrary(restoreFocus);
                    }
                });
            } catch (Exception error) { post(() -> { if (version == requestVersion) handleError(error); }); }
        });
    }

    private void loadLibrary(boolean restoreFocus) {
        if (!api.hasServer() || !authenticated) { showWelcome(); showConnection(); return; }
        final int version = ++requestVersion;
        final String path = libraryPath();
        showBusy(); updateNavigation();
        io.execute(() -> {
            if (destroyed || version != requestVersion) return;
            try {
                JSONObject response = api.get(path);
                post(() -> { if (version == requestVersion) renderLibrary(response, restoreFocus); });
            } catch (Exception error) { post(() -> { if (version == requestVersion) handleError(error); }); }
        });
    }

    private String libraryPath() {
        StringBuilder path = new StringBuilder("/api/library?pageSize=40&page=").append(page)
                .append("&sort=").append(sort).append("&q=").append(encode(query))
                .append("&directory=").append(encode(directory));
        if ("recent".equals(section)) path.append("&recent=true");
        else if ("library".equals(section)) path.append("&recursive=true");
        return path.toString();
    }

    private void renderLibrary(JSONObject response, boolean restoreFocus) {
        content.removeAllViews(); focusTargets.clear();
        JSONArray items = response.optJSONArray("items");
        JSONArray folders = response.optJSONArray("directories");
        int total = response.optInt("total");
        int lastPage = Math.max(1, (total + 39) / 40);
        if (page > lastPage) { page = lastPage; loadLibrary(restoreFocus); return; }
        updatePagination(total);
        summary.setText(query.isEmpty() ? total + " 个视频 · 本地珍藏，自在观看" : "“" + query + "” · 找到 " + total + " 个视频");
        int available = (int) (getResources().getDisplayMetrics().widthPixels
                / getResources().getDisplayMetrics().density) - 48 - 160 - 27;
        int columns = Math.max(2, Math.min(5, available / 172));
        int cardWidth = Math.max(120, (available - (columns - 1) * 14) / columns);
        if ("library".equals(section) && query.isEmpty() && directory.isEmpty() && page == 1) {
            content.addView(hero(), lp(-1, dp(151)));
            TextView collection = label("你的片库", 16, TvStyle.TEXT);
            LinearLayout.LayoutParams p = lp(-1, -2); p.topMargin = dp(20); p.bottomMargin = dp(12);
            content.addView(collection, p);
        }
        if ("folders".equals(section) && query.isEmpty() && page == 1 && folders != null && folders.length() > 0) {
            List<View> folderViews = new ArrayList<>();
            for (int i = 0; i < folders.length(); i++) {
                JSONObject folder = folders.optJSONObject(i);
                if (folder != null) folderViews.add(folderCard(folder));
            }
            addGrid(folderViews, columns);
            if (items != null && items.length() > 0) {
                TextView title = label("本层视频", 15, TvStyle.TEXT);
                LinearLayout.LayoutParams p = lp(-1, -2); p.topMargin = dp(9); p.bottomMargin = dp(12); content.addView(title, p);
            }
        }
        if (items != null && items.length() > 0) {
            List<View> cards = new ArrayList<>();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item != null) cards.add(videoCard(item, cardWidth));
            }
            addGrid(cards, columns);
        } else if (!("folders".equals(section) && folders != null && folders.length() > 0 && query.isEmpty())) {
            if ("recent".equals(section)) addNotice("还没有观看记录", "播放视频后，进度会出现在这里。电脑关闭缓存时，不保存观看记录。", "浏览全部视频", () -> selectLibrary());
            else if (!query.isEmpty()) addNotice("没有找到匹配的视频", "试试更短的关键词，或清空搜索查看片库。", "清空搜索", () -> { query = ""; search.setText(""); page = 1; loadLibrary(true); });
            else addNotice("好故事，从你的珍藏开始", "在电脑的影院设置中添加视频目录，再回到这里刷新片库。", "刷新片库", this::refreshIndex);
        }
        scroll.scrollTo(0, 0);
        if (restoreFocus) restoreCardFocus();
    }

    private void addGrid(List<View> views, int columns) {
        for (int start = 0; start < views.size(); start += columns) {
            LinearLayout line = row(); line.setGravity(Gravity.TOP); line.setClipChildren(false); line.setClipToPadding(false);
            for (int col = 0; col < columns; col++) {
                View child = start + col < views.size() ? views.get(start + col) : new View(this);
                LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, -2, 1);
                if (col > 0) params.leftMargin = dp(14);
                line.addView(child, params);
            }
            LinearLayout.LayoutParams params = lp(-1, -2); params.bottomMargin = dp(15); content.addView(line, params);
        }
    }

    private View videoCard(JSONObject item, int width) {
        String id = item.optString("id");
        String title = item.optString("title", item.optString("name"));
        LinearLayout card = column();
        card.setPadding(dp(2), dp(2), dp(2), dp(2));
        card.setBackground(TvStyle.focusBackground(this, false));
        card.setFocusable(true); card.setClickable(true);
        card.setTag("video:" + id);
        card.setContentDescription(title + "，" + item.optString("extension").toUpperCase(Locale.ROOT));
        TvStyle.focusMotion(card, true);
        View.OnFocusChangeListener motion = card.getOnFocusChangeListener();
        card.setOnFocusChangeListener((view, focused) -> {
            motion.onFocusChange(view, focused);
            if (focused) focusedKey = String.valueOf(view.getTag());
        });
        FrameLayout cover = new FrameLayout(this);
        cover.setClipToOutline(true);
        cover.setBackground(TvStyle.rounded(TvStyle.PANEL, Color.TRANSPARENT, 6, this));
        cover.addView(new TvStyle.CoverView(this, id, item.optString("extension")), new FrameLayout.LayoutParams(-1, -1));
        JSONObject progress = item.optJSONObject("progress");
        if (progress != null && progress.optDouble("duration") > 0 && progress.optDouble("position") > 0) {
            double fraction = Math.min(1, progress.optDouble("position") / progress.optDouble("duration"));
            TextView watched = label("已观看 " + Math.round(fraction * 100) + "%", 8, TvStyle.MINT);
            watched.setPadding(dp(7), dp(4), dp(7), dp(4));
            watched.setBackground(TvStyle.rounded(0xd5122823, Color.TRANSPARENT, 4, this));
            FrameLayout.LayoutParams tagParams = new FrameLayout.LayoutParams(-2, -2, Gravity.BOTTOM | Gravity.RIGHT);
            tagParams.setMargins(0, 0, dp(7), dp(8)); cover.addView(watched, tagParams);
            ProgressBar bar = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
            bar.setMax(1000); bar.setProgress((int) (fraction * 1000));
            bar.setProgressTintList(android.content.res.ColorStateList.valueOf(TvStyle.MINT));
            bar.setProgressBackgroundTintList(android.content.res.ColorStateList.valueOf(0x60445d55));
            cover.addView(bar, new FrameLayout.LayoutParams(-1, dp(3), Gravity.BOTTOM));
        }
        card.addView(cover, lp(-1, dp(width * 9f / 16)));
        LinearLayout caption = column(); caption.setPadding(dp(9), dp(10), dp(9), dp(10));
        TextView name = label(title, 12, TvStyle.TEXT);
        name.setMaxLines(2); name.setMinLines(2); name.setEllipsize(TextUtils.TruncateAt.END);
        name.setLineSpacing(dp(3), 1); caption.addView(name, lp(-1, -2));
        String meta = item.optString("extension").toUpperCase(Locale.ROOT) + "  ·  " + size(item.optDouble("size"));
        TextView info = label(meta, 9, TvStyle.MUTED);
        LinearLayout.LayoutParams infoParams = lp(-1, -2); infoParams.topMargin = dp(7); caption.addView(info, infoParams);
        card.addView(caption);
        card.setOnClickListener(v -> {
            focusedKey = "video:" + id;
            refreshAfterPlayback = true;
            startActivity(new Intent(this, PlaybackActivity.class).putExtra("id", id));
        });
        focusTargets.add(card);
        return card;
    }

    private View folderCard(JSONObject folder) {
        String path = folder.optString("path"), name = folder.optString("name");
        LinearLayout card = column(); card.setPadding(dp(15), dp(17), dp(15), dp(15));
        card.setBackground(TvStyle.focusBackground(this, false)); card.setFocusable(true); card.setClickable(true);
        card.setTag("folder:" + path); card.setContentDescription("文件夹 " + name);
        TvStyle.focusMotion(card, true);
        View.OnFocusChangeListener motion = card.getOnFocusChangeListener();
        card.setOnFocusChangeListener((v, focused) -> { motion.onFocusChange(v, focused); if (focused) focusedKey = String.valueOf(v.getTag()); });
        card.addView(new TvStyle.IconView(this, "folder", TvStyle.MINT), lp(dp(30), dp(30)));
        TextView title = label(name, 13, TvStyle.TEXT); title.setSingleLine(true); title.setEllipsize(TextUtils.TruncateAt.END);
        LinearLayout.LayoutParams titleParams = lp(-1, -2); titleParams.topMargin = dp(13); card.addView(title, titleParams);
        TextView count = label(folder.optInt("count") + " 个视频", 9, TvStyle.MUTED);
        LinearLayout.LayoutParams countParams = lp(-1, -2); countParams.topMargin = dp(6); card.addView(count, countParams);
        card.setOnClickListener(v -> { directory = path; query = ""; search.setText(""); page = 1; focusedKey = ""; loadLibrary(true); });
        focusTargets.add(card); return card;
    }

    private View hero() {
        FrameLayout hero = new FrameLayout(this);
        hero.setBackground(TvStyle.rounded(TvStyle.PANEL, Color.TRANSPARENT, 10, this)); hero.setClipToOutline(true);
        ImageView image = new ImageView(this); image.setScaleType(ImageView.ScaleType.CENTER_CROP);
        try (InputStream stream = getAssets().open("cinema-hero.webp")) { image.setImageDrawable(Drawable.createFromStream(stream, null)); }
        catch (Exception ignored) { image.setBackgroundColor(0xff123735); }
        hero.addView(image, new FrameLayout.LayoutParams(-1, -1));
        View shade = new View(this);
        shade.setBackground(new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, new int[]{0xf00b1719, 0x70102024, 0x00102024}));
        hero.addView(shade, new FrameLayout.LayoutParams(-1, -1));
        LinearLayout copy = column(); copy.setPadding(dp(24), dp(19), dp(24), dp(16));
        TextView eyebrow = label("YOUR PRIVATE CINEMA", 8, TvStyle.MINT); eyebrow.setLetterSpacing(.18f); copy.addView(eyebrow);
        TextView title = label("让好故事，在身边发生。", 25, TvStyle.TEXT);
        title.setTypeface(Typeface.create("sans-serif-light", Typeface.NORMAL));
        LinearLayout.LayoutParams titleParams = lp(-1, -2); titleParams.topMargin = dp(16); copy.addView(title, titleParams);
        TextView note = label("本地珍藏  /  大屏沉浸  /  自在观看", 10, 0xffafc7c1);
        LinearLayout.LayoutParams noteParams = lp(-1, -2); noteParams.topMargin = dp(13); copy.addView(note, noteParams);
        hero.addView(copy, new FrameLayout.LayoutParams(-1, -1)); return hero;
    }

    private void restoreCardFocus() {
        content.post(() -> {
            if (destroyed) return;
            for (View target : focusTargets) {
                if (focusedKey.equals(target.getTag())) { target.requestFocus(); return; }
            }
            if (!focusTargets.isEmpty()) focusTargets.get(0).requestFocus();
        });
    }

    private void updatePagination(int total) {
        int pages = Math.max(1, (total + 39) / 40);
        pageLabel.setText("第 " + page + " / " + pages + " 页");
        previous.setEnabled(page > 1); previous.setAlpha(page > 1 ? 1 : .4f);
        next.setEnabled(page < pages); next.setAlpha(page < pages ? 1 : .4f);
    }

    private void showBusy() {
        content.removeAllViews(); focusTargets.clear();
        previous.setEnabled(false); next.setEnabled(false);
        FrameLayout box = new FrameLayout(this);
        ProgressBar spinner = new ProgressBar(this); spinner.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(TvStyle.MINT));
        spinner.setContentDescription("正在加载视频库");
        box.addView(spinner, new FrameLayout.LayoutParams(dp(32), dp(32), Gravity.CENTER));
        content.addView(box, lp(-1, dp(180)));
    }

    private void showWelcome() {
        authenticated = false;
        connection.setText(api.hasServer() ? "○  等待连接" : "○  尚未连接");
        content.removeAllViews(); focusTargets.clear();
        content.addView(hero(), lp(-1, dp(160)));
        addNotice("把你的影院，带到大屏", "连接运行映屿服务的电脑，输入配对码，即可浏览和播放你的本地视频。", "连接电脑", this::showConnection);
        updatePagination(0);
    }

    private void showNotice(String title, String text, String action, Runnable click) {
        content.removeAllViews(); focusTargets.clear(); addNotice(title, text, action, click);
    }

    private void addNotice(String title, String text, String action, Runnable click) {
        LinearLayout box = column(); box.setPadding(dp(22), dp(25), dp(22), dp(23));
        box.setBackground(TvStyle.rounded(TvStyle.PANEL, TvStyle.BORDER, 10, this));
        TextView name = label(title, 20, TvStyle.TEXT); box.addView(name);
        TextView hint = label(text, 12, TvStyle.MUTED); hint.setLineSpacing(dp(5), 1);
        LinearLayout.LayoutParams hintParams = lp(-1, -2); hintParams.topMargin = dp(13); box.addView(hint, hintParams);
        TextView button = TvStyle.button(this, action, true); button.setOnClickListener(v -> click.run());
        LinearLayout.LayoutParams buttonParams = lp(-2, dp(39)); buttonParams.topMargin = dp(21); box.addView(button, buttonParams);
        LinearLayout.LayoutParams boxParams = lp(-1, -2); boxParams.topMargin = dp(14); content.addView(box, boxParams);
        focusTargets.add(button);
    }

    private void searchNow() {
        query = search.getText().toString().trim(); page = 1; focusedKey = "";
        InputMethodManager keyboard = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (keyboard != null) keyboard.hideSoftInputFromWindow(search.getWindowToken(), 0);
        loadLibrary(true);
    }

    private String sortName() { return "newest".equals(sort) ? "最近更新" : "size".equals(sort) ? "文件大小" : "名称排序"; }
    private void chooseSort() {
        String[] names = {"名称排序", "最近更新", "文件大小"};
        String[] values = {"name", "newest", "size"};
        int selected = "newest".equals(sort) ? 1 : "size".equals(sort) ? 2 : 0;
        new AlertDialog.Builder(this).setTitle("排序方式").setSingleChoiceItems(names, selected, (dialog, which) -> {
            sort = values[which]; sortButton.setText(sortName() + " ▾"); page = 1; focusedKey = "";
            dialog.dismiss(); loadLibrary(true);
        }).setNegativeButton("返回", null).show();
    }

    private void refreshIndex() {
        if (!authenticated) { showConnection(); return; }
        final int version = ++requestVersion; showBusy();
        io.execute(() -> {
            if (destroyed || version != requestVersion) return;
            try { api.post("/api/refresh", new JSONObject()); post(() -> { if (version == requestVersion) loadLibrary(true); }); }
            catch (Exception error) { post(() -> { if (version == requestVersion) handleError(error); }); }
        });
    }

    private void handleError(Exception error) {
        if (error instanceof ApiClient.ApiException && ((ApiClient.ApiException) error).status == 401) {
            api.clearSession(); authenticated = false; connection.setText("○  配对已失效");
            showNotice("需要重新配对", "电脑服务可能已重启。输入电脑显示的新配对码即可继续。", "重新配对", this::showConnection);
            showConnection(); return;
        }
        connection.setText("○  连接需要检查");
        showNotice("暂时无法读取片库", friendly(error), "重试连接", () -> connectAndLoad(true));
    }

    private void showConnection() {
        if (destroyed || isFinishing() || (connectionDialog != null && connectionDialog.isShowing())) return;
        final Dialog dialog = new Dialog(this);
        connectionDialog = dialog;
        dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
        LinearLayout panel = column(); panel.setPadding(dp(29), dp(25), dp(29), dp(23));
        panel.setBackground(TvStyle.rounded(TvStyle.PANEL, TvStyle.BORDER, 14, this));
        LinearLayout header = row();
        TextView title = label("连接你的影院", 24, TvStyle.TEXT);
        header.addView(title, new LinearLayout.LayoutParams(0, -2, 1));
        TextView close = TvStyle.button(this, "关闭", false); close.setTextSize(11); close.setOnClickListener(v -> dialog.dismiss());
        header.addView(close, lp(-2, dp(35))); panel.addView(header);
        TextView introduction = label("电视与电脑连接同一局域网，电脑上的映屿服务需保持运行。", 11, TvStyle.MUTED);
        introduction.setLineSpacing(dp(4), 1);
        LinearLayout.LayoutParams introParams = lp(-1, -2); introParams.topMargin = dp(12); introParams.bottomMargin = dp(20); panel.addView(introduction, introParams);
        panel.addView(label("电脑服务地址", 11, TvStyle.MUTED));
        EditText address = dialogInput("例如 http://192.168.1.8:9527", false);
        address.setText(api.hasServer() ? api.baseUrl() : "");
        LinearLayout.LayoutParams inputParams = lp(-1, dp(44)); inputParams.topMargin = dp(7); panel.addView(address, inputParams);
        TextView codeLabel = label("六位配对码", 11, TvStyle.MUTED);
        LinearLayout.LayoutParams codeParams = lp(-1, -2); codeParams.topMargin = dp(17); panel.addView(codeLabel, codeParams);
        EditText code = dialogInput("电脑页面 → 手机访问 → 配对码", true);
        code.setFilters(new android.text.InputFilter[]{new android.text.InputFilter.LengthFilter(6)});
        LinearLayout.LayoutParams codeInputParams = lp(-1, dp(44)); codeInputParams.topMargin = dp(7); panel.addView(code, codeInputParams);
        dialogStatus = label(authenticated ? "已配对，可直接保存当前连接。" : "首次连接需要输入电脑上显示的六位数字。", 11, TvStyle.MUTED);
        dialogStatus.setLineSpacing(dp(4), 1);
        LinearLayout.LayoutParams statusParams = lp(-1, dp(39)); statusParams.topMargin = dp(12); panel.addView(dialogStatus, statusParams);
        LinearLayout actions = row();
        TextView discover = TvStyle.button(this, "自动发现电脑", false);
        TextView save = TvStyle.button(this, "保存并连接", true);
        actions.addView(discover, new LinearLayout.LayoutParams(0, dp(43), 1));
        LinearLayout.LayoutParams saveParams = new LinearLayout.LayoutParams(0, dp(43), 1); saveParams.leftMargin = dp(12); actions.addView(save, saveParams);
        panel.addView(actions);
        LinearLayout extraActions = row();
        TextView clear = TvStyle.button(this, "清除配对", false); clear.setTextSize(10);
        extraActions.addView(clear, lp(-2, dp(33)));
        extraActions.addView(new View(this), new LinearLayout.LayoutParams(0, 1, 1));
        TextView device = TvStyle.button(this, "设备信息", false); device.setTextSize(10);
        device.setOnClickListener(v -> showDeviceInfo());
        extraActions.addView(device, lp(-2, dp(33)));
        LinearLayout.LayoutParams extraParams = lp(-1, dp(33)); extraParams.topMargin = dp(13);
        panel.addView(extraActions, extraParams);
        clear.setOnClickListener(v -> {
            connectionAttempt++; requestVersion++;
            api.clearSession(); authenticated = false; connection.setText("○  需要配对");
            setDialogStatus("已清除配对，请输入六位配对码后重新连接。", false); code.requestFocus();
        });
        discover.setOnClickListener(v -> {
            discover.setEnabled(false); setDialogStatus("正在查找同一局域网中的映屿服务…", false);
            ServerDiscovery.discover(this, servers -> {
                if (destroyed || isFinishing() || !dialog.isShowing()) return;
                discover.setEnabled(true);
                if (servers.isEmpty()) { setDialogStatus("没有找到电脑。请确认服务已运行，或手动输入局域网地址。", true); return; }
                String[] choices = servers.toArray(new String[0]);
                new AlertDialog.Builder(this).setTitle("选择电脑服务").setItems(choices, (picker, index) -> {
                    address.setText(choices[index]); setDialogStatus("已选择电脑，请输入配对码并连接。", false); code.requestFocus();
                }).setNegativeButton("返回", null).show();
            });
        });
        save.setOnClickListener(v -> {
            final String target = address.getText().toString().trim(), pairing = code.getText().toString().trim();
            if (target.isEmpty()) { setDialogStatus("请输入电脑服务地址，或使用自动发现。", true); address.requestFocus(); return; }
            if (!pairing.isEmpty() && !pairing.matches("\\d{6}")) { setDialogStatus("配对码应为六位数字。", true); code.requestFocus(); return; }
            final int attempt = ++connectionAttempt;
            final int previousVersion = ++requestVersion;
            save.setEnabled(false); discover.setEnabled(false); clear.setEnabled(false);
            address.setEnabled(false); code.setEnabled(false); setDialogStatus("正在连接电脑…", false);
            io.execute(() -> {
                try {
                    api.setServer(target);
                    JSONObject state = api.get("/api/state");
                    boolean paired = state.optBoolean("authenticated");
                    if (!paired && pairing.isEmpty()) throw new IllegalArgumentException("请输入电脑上显示的六位配对码。");
                    if (!paired) { api.pair(pairing); state = api.get("/api/state"); }
                    if (!state.optBoolean("authenticated")) throw new IllegalArgumentException("配对尚未完成，请检查配对码后重试。");
                    post(() -> {
                        if (attempt != connectionAttempt || previousVersion != requestVersion) return;
                        authenticated = true; connection.setText("●  已连接 · " + hostLabel());
                        dialog.dismiss(); page = 1; focusedKey = ""; loadLibrary(true);
                    });
                } catch (Exception error) {
                    post(() -> {
                        if (attempt != connectionAttempt) return;
                        save.setEnabled(true); discover.setEnabled(true); clear.setEnabled(true);
                        address.setEnabled(true); code.setEnabled(true); authenticated = false;
                        connection.setText("○  等待连接"); setDialogStatus(friendly(error), true);
                    });
                }
            });
        });
        // On a 960 x 540 dp TV this normally wraps to the content height. Smaller
        // output modes, large fonts and the on-screen keyboard can scroll every
        // field and action into view instead of cropping the bottom controls.
        BoundedScrollView dialogScroll = new BoundedScrollView(this,
                Math.max(dp(200), getResources().getDisplayMetrics().heightPixels - dp(48)));
        dialogScroll.setFillViewport(false);
        dialogScroll.setVerticalScrollBarEnabled(true);
        dialogScroll.setClipToOutline(true);
        dialogScroll.setBackground(TvStyle.rounded(TvStyle.PANEL, TvStyle.BORDER, 14, this));
        panel.setBackgroundColor(Color.TRANSPARENT);
        dialogScroll.addView(panel, new ScrollView.LayoutParams(-1, -2));
        dialog.setContentView(dialogScroll);
        dialog.setOnDismissListener(d -> { connectionAttempt++; if (connectionDialog == dialog) connectionDialog = null; });
        Window window = dialog.getWindow();
        if (window != null) {
            window.setBackgroundDrawableResource(android.R.color.transparent);
            window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            window.setDimAmount(.72f);
            window.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN
                    | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        }
        dialog.show();
        if (window != null) window.setLayout(Math.min(dp(570), getResources().getDisplayMetrics().widthPixels - dp(70)), -2);
        if (api.hasServer()) save.requestFocus(); else discover.requestFocus();
    }

    private void showDeviceInfo() {
        if (destroyed || isFinishing() || (deviceDialog != null && deviceDialog.isShowing())) return;
        LinearLayout panel = column();
        panel.setPadding(dp(20), dp(4), dp(20), dp(12));
        TextView note = label("以下为系统报告信息，实际播放结果还取决于片源与连接方式。", 11, TvStyle.MUTED);
        note.setLineSpacing(dp(4), 1);
        panel.addView(note, lp(-1, -2));
        BoundedScrollView information = new BoundedScrollView(this,
                Math.max(dp(120), Math.min(dp(300), getResources().getDisplayMetrics().heightPixels - dp(190))));
        information.setFocusable(true);
        information.setVerticalScrollBarEnabled(true);
        information.setPadding(0, dp(12), dp(9), 0);
        TextView details = label(DeviceInfo.summary(this), 12, TvStyle.TEXT);
        details.setSingleLine(false);
        details.setLineSpacing(dp(5), 1);
        details.setHorizontallyScrolling(false);
        information.addView(details, new ScrollView.LayoutParams(-1, -2));
        panel.addView(information, lp(-1, -2));
        AlertDialog infoDialog = new AlertDialog.Builder(this)
                .setTitle("设备信息").setView(panel).setPositiveButton("关闭", null).create();
        deviceDialog = infoDialog;
        infoDialog.setOnDismissListener(d -> { if (deviceDialog == infoDialog) deviceDialog = null; });
        infoDialog.show();
        Window window = infoDialog.getWindow();
        if (window != null) window.setLayout(
                Math.min(dp(650), getResources().getDisplayMetrics().widthPixels - dp(70)), -2);
        information.post(() -> { if (!destroyed && infoDialog.isShowing()) information.requestFocus(); });
    }

    private static final class BoundedScrollView extends ScrollView {
        private final int maximumHeight;
        BoundedScrollView(android.content.Context context, int maximumHeight) {
            super(context);
            this.maximumHeight = maximumHeight;
        }
        @Override protected void onMeasure(int widthSpec, int heightSpec) {
            if (MeasureSpec.getMode(heightSpec) == MeasureSpec.UNSPECIFIED
                    || MeasureSpec.getSize(heightSpec) > maximumHeight)
                heightSpec = MeasureSpec.makeMeasureSpec(maximumHeight, MeasureSpec.AT_MOST);
            super.onMeasure(widthSpec, heightSpec);
        }
    }

    private EditText dialogInput(String hint, boolean digits) {
        EditText input = new EditText(this);
        input.setTextSize(13); input.setTextColor(TvStyle.TEXT); input.setHintTextColor(TvStyle.MUTED);
        input.setHint(hint); input.setSingleLine(true); input.setPadding(dp(13), 0, dp(13), 0);
        input.setInputType(digits ? InputType.TYPE_CLASS_NUMBER : InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setBackground(TvStyle.focusBackground(this, false));
        input.setImeOptions(EditorInfo.IME_ACTION_NEXT | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        return input;
    }

    private void setDialogStatus(String text, boolean error) {
        if (dialogStatus != null) { dialogStatus.setText(text); dialogStatus.setTextColor(error ? TvStyle.ERROR : TvStyle.MUTED); }
    }

    private String hostLabel() {
        String address = api.baseUrl();
        return address.replaceFirst("^https?://", "").replaceAll("/$", "");
    }

    private void selectLibrary() {
        section = "library"; directory = ""; query = ""; search.setText(""); page = 1; focusedKey = "";
        updateNavigation(); loadLibrary(true);
    }

    private void goUp() {
        if (directory.isEmpty()) return;
        int slash = directory.lastIndexOf('/'); directory = slash < 0 ? "" : directory.substring(0, slash);
        page = 1; focusedKey = ""; loadLibrary(true);
    }

    @Override public void onBackPressed() {
        if (!query.isEmpty()) { query = ""; search.setText(""); page = 1; loadLibrary(true); return; }
        if (!directory.isEmpty()) { goUp(); return; }
        if (!"library".equals(section)) { selectLibrary(); return; }
        super.onBackPressed();
    }

    private static String encode(String text) {
        try { return URLEncoder.encode(text, "UTF-8"); } catch (Exception ignored) { return ""; }
    }

    private static String size(double bytes) {
        if (bytes >= 1024d * 1024 * 1024) return String.format(Locale.ROOT, "%.1f GB", bytes / (1024d * 1024 * 1024));
        return String.format(Locale.ROOT, "%.0f MB", bytes / (1024d * 1024));
    }

    private static String friendly(Exception error) {
        String message = error.getMessage();
        return message == null || message.trim().isEmpty() ? "无法连接电脑，请检查服务地址、同一局域网和防火墙设置。" : message;
    }
}
