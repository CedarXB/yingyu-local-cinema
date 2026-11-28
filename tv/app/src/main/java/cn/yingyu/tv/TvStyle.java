package cn.yingyu.tv;

import android.content.Context;
import android.content.res.ColorStateList;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.StateListDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/** Shared TV visual language. Everything is rendered locally; no CDN or web UI. */
public final class TvStyle {
    public static final int BACKGROUND = Color.rgb(11, 17, 20);
    public static final int SURFACE = Color.rgb(20, 29, 33);
    public static final int PANEL = Color.rgb(16, 24, 28);
    public static final int BORDER = Color.rgb(39, 53, 58);
    public static final int TEXT = Color.rgb(240, 246, 244);
    public static final int MUTED = Color.rgb(147, 166, 169);
    public static final int MINT = Color.rgb(176, 239, 210);
    public static final int DARK = Color.rgb(15, 38, 30);
    public static final int ERROR = Color.rgb(255, 177, 165);

    private TvStyle() { }

    public static int dp(Context context, float value) {
        return Math.round(value * context.getResources().getDisplayMetrics().density);
    }

    public static TextView text(Context context, String value, float size, int color) {
        TextView view = new TextView(context);
        view.setText(value);
        view.setTextSize(size);
        view.setTextColor(color);
        view.setFontFeatureSettings("kern");
        view.setTypeface(Typeface.create("sans-serif", Typeface.NORMAL));
        view.setIncludeFontPadding(false);
        return view;
    }

    public static GradientDrawable rounded(int color, int stroke, float radius, Context context) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(context, radius));
        if (stroke != Color.TRANSPARENT) shape.setStroke(dp(context, 1), stroke);
        return shape;
    }

    public static StateListDrawable focusBackground(Context context, boolean primary) {
        StateListDrawable drawable = new StateListDrawable();
        drawable.addState(new int[]{android.R.attr.state_focused},
                rounded(primary ? MINT : Color.rgb(35, 60, 53), MINT, 8, context));
        drawable.addState(new int[]{android.R.attr.state_activated},
                rounded(Color.rgb(28, 50, 43), Color.TRANSPARENT, 8, context));
        drawable.addState(new int[]{android.R.attr.state_enabled},
                rounded(primary ? Color.rgb(137, 210, 177) : SURFACE, primary ? Color.TRANSPARENT : BORDER, 8, context));
        drawable.addState(new int[]{}, rounded(PANEL, Color.TRANSPARENT, 8, context));
        return drawable;
    }

    public static TextView button(Context context, String label, boolean primary) {
        TextView button = text(context, label, 13, primary ? DARK : TEXT);
        button.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        button.setGravity(Gravity.CENTER);
        button.setPadding(dp(context, 17), dp(context, 11), dp(context, 17), dp(context, 11));
        button.setMinimumHeight(dp(context, 42));
        button.setSingleLine(true);
        button.setFocusable(true);
        button.setClickable(true);
        button.setBackground(focusBackground(context, primary));
        button.setTextColor(new ColorStateList(new int[][]{
                new int[]{-android.R.attr.state_enabled}, new int[]{}
        }, new int[]{MUTED, primary ? DARK : TEXT}));
        focusMotion(button, false);
        return button;
    }

    public static void focusMotion(View view, boolean card) {
        view.setOnFocusChangeListener((target, focused) -> {
            target.animate().scaleX(focused ? (card ? 1.035f : 1.025f) : 1f)
                    .scaleY(focused ? (card ? 1.035f : 1.025f) : 1f).setDuration(140).start();
            target.setElevation(dp(target.getContext(), focused ? 8 : 0));
        });
    }

    public static LinearLayout nav(Context context, String icon, String label) {
        LinearLayout row = new LinearLayout(context);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.setPadding(dp(context, 15), dp(context, 13), dp(context, 12), dp(context, 13));
        row.setBackground(focusBackground(context, false));
        row.setFocusable(true);
        row.setClickable(true);
        IconView image = new IconView(context, icon, MINT);
        LinearLayout.LayoutParams imageParams = new LinearLayout.LayoutParams(dp(context, 20), dp(context, 20));
        imageParams.rightMargin = dp(context, 11);
        row.addView(image, imageParams);
        TextView title = text(context, label, 14, TEXT);
        title.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        row.addView(title);
        focusMotion(row, false);
        return row;
    }

    public static final class IconView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final String kind;
        private final int color;

        public IconView(Context context, String kind, int color) {
            super(context);
            this.kind = kind;
            this.color = color;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            canvas.save();
            canvas.scale(getWidth() / 24f, getHeight() / 24f);
            paint.setColor(color);
            paint.setStyle(Paint.Style.STROKE);
            paint.setStrokeWidth(1.6f);
            paint.setStrokeCap(Paint.Cap.ROUND);
            paint.setStrokeJoin(Paint.Join.ROUND);
            if ("folder".equals(kind)) {
                Path p = new Path();
                p.moveTo(3, 7); p.lineTo(3, 5); p.lineTo(10, 5); p.lineTo(12, 8); p.lineTo(21, 8);
                p.lineTo(21, 20); p.lineTo(3, 20); p.close();
                canvas.drawPath(p, paint);
            } else if ("clock".equals(kind)) {
                canvas.drawCircle(12, 12, 8.5f, paint);
                canvas.drawLine(12, 7, 12, 12, paint); canvas.drawLine(12, 12, 16, 14, paint);
            } else if ("settings".equals(kind)) {
                canvas.drawCircle(12, 12, 4, paint); canvas.drawCircle(12, 12, 9, paint);
                for (int i = 0; i < 8; i++) {
                    canvas.save(); canvas.rotate(i * 45, 12, 12);
                    canvas.drawLine(12, 1, 12, 4, paint); canvas.restore();
                }
            } else {
                canvas.drawRoundRect(new RectF(3, 4, 21, 20), 2, 2, paint);
                canvas.drawLine(7, 4, 7, 20, paint); canvas.drawLine(17, 4, 17, 20, paint);
                canvas.drawLine(3, 9, 7, 9, paint); canvas.drawLine(3, 15, 7, 15, paint);
                canvas.drawLine(17, 9, 21, 9, paint); canvas.drawLine(17, 15, 21, 15, paint);
            }
            canvas.restore();
        }
    }

    /** Intentional cover art for files without a server thumbnail; never pretends to be a video frame. */
    public static final class CoverView extends View {
        private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final int variant;
        private final String extension;
        private static final int[][] PALETTES = {
                {0xff133c3b, 0xff10252d}, {0xff29324c, 0xff151e2f},
                {0xff4b3933, 0xff251f28}, {0xff314137, 0xff172b29},
                {0xff41394b, 0xff242333}, {0xff234152, 0xff172631}
        };

        public CoverView(Context context, String id, String extension) {
            super(context);
            this.variant = (id.hashCode() & 0x7fffffff) % PALETTES.length;
            this.extension = extension;
            setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        }

        @Override protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth(), h = getHeight();
            paint.setShader(new android.graphics.LinearGradient(0, 0, w, h,
                    PALETTES[variant][0], PALETTES[variant][1], android.graphics.Shader.TileMode.CLAMP));
            paint.setStyle(Paint.Style.FILL);
            canvas.drawRect(0, 0, w, h, paint);
            paint.setShader(null);
            paint.setColor(0x16c3f8e1);
            canvas.drawCircle(w * .88f, h * .1f, h * .9f, paint);
            paint.setColor(0x10ffffff);
            canvas.drawCircle(w * .68f, h * 1.1f, h * .95f, paint);
            float unit = h / 100f;
            canvas.save(); canvas.translate(w * .62f, h * .45f); canvas.rotate(-12);
            paint.setColor(0x448dd9b7); paint.setStyle(Paint.Style.STROKE); paint.setStrokeWidth(1.3f * unit);
            canvas.drawRoundRect(new RectF(-25 * unit, -22 * unit, 25 * unit, 12 * unit), 3 * unit, 3 * unit, paint);
            canvas.drawRoundRect(new RectF(-20 * unit, -17 * unit, 30 * unit, 17 * unit), 3 * unit, 3 * unit, paint);
            Path play = new Path(); play.moveTo(0, -9 * unit); play.lineTo(11 * unit, -2 * unit); play.lineTo(0, 5 * unit); play.close();
            paint.setStyle(Paint.Style.FILL); paint.setColor(0x99c7f4df); canvas.drawPath(play, paint);
            canvas.restore();
            paint.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
            paint.setTextSize(8 * unit); paint.setColor(0x80d8ece6);
            canvas.drawText("LOCAL CINEMA", 12 * unit, h - 13 * unit, paint);
            paint.setTextSize(9 * unit); paint.setColor(0xccd6e9e1);
            canvas.drawText(extension.toUpperCase(java.util.Locale.ROOT), 12 * unit, 19 * unit, paint);
        }
    }
}
