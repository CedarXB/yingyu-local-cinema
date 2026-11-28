package cn.yingyu.tv;

/** Timeline arithmetic kept independent of Android, so sliding-window regressions are testable. */
final class PlaybackMath {
    private PlaybackMath() {}
    static boolean finite(double value) { return !Double.isNaN(value) && !Double.isInfinite(value); }
    static double clampTarget(double duration, double target) { return Math.max(0, Math.min(Math.max(0, duration - .1), finite(target) ? target : 0)); }
    static double position(double duration, double offset, double windowStart, double current) { return Math.max(0, Math.min(duration, offset + windowStart + current)); }
    static long initialSeekMillis(double target, double offset, double windowStart, double windowDuration) {
        double local = target - offset - windowStart;
        return finite(local) && local >= 0 && local + .05 < windowDuration ? Math.round(local * 1000) : -1;
    }
    static long bufferedSeekMillis(double target, double offset, double windowStart, double current, double buffered) {
        if (!finite(target) || !finite(offset) || !finite(windowStart) || !finite(current) || !finite(buffered)) return -1;
        double local = target - offset - windowStart;
        return local >= 0 && local < buffered - .2 && local >= current - 7 ? Math.round(local * 1000) : -1;
    }
}
