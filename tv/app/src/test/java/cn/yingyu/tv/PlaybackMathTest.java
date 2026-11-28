package cn.yingyu.tv;

import org.junit.Test;
import static org.junit.Assert.*;

public class PlaybackMathTest {
    @Test public void prerollWaitsUntilTheActualWindowCoversTheTarget() {
        assertEquals(-1, PlaybackMath.initialSeekMillis(656, 650, 0, 4));
        assertEquals(6000, PlaybackMath.initialSeekMillis(656, 650, 0, 8));
        assertEquals(4000, PlaybackMath.initialSeekMillis(656, 650, 2, 8));
        assertEquals(-1, PlaybackMath.initialSeekMillis(656, 650, 7, 8));
    }
    @Test public void slidingWindowPreservesFullMoviePosition() {
        assertEquals(3635, PlaybackMath.position(10000, 3600, 0, 35), .001);
        assertEquals(3635, PlaybackMath.position(10000, 3600, 20, 15), .001);
    }
    @Test public void bufferedSeekUsesSessionAndWindowOffsets() {
        assertEquals(11000, PlaybackMath.bufferedSeekMillis(3631, 3600, 20, 15, 30));
        assertEquals(-1, PlaybackMath.bufferedSeekMillis(3599, 3600, 20, 15, 30));
        assertEquals(-1, PlaybackMath.bufferedSeekMillis(3630, 3600, 20, 25, 30));
        assertEquals(-1, PlaybackMath.bufferedSeekMillis(3650, 3600, 20, 15, 30));
    }
    @Test public void targetsAvoidSeekingBeyondMovieOrUsingInvalidNumbers() {
        assertEquals(99.9, PlaybackMath.clampTarget(100, 150), .001);
        assertEquals(0, PlaybackMath.clampTarget(100, -1), .001);
        assertEquals(0, PlaybackMath.clampTarget(100, Double.NaN), .001);
        assertEquals(0, PlaybackMath.clampTarget(100, Double.POSITIVE_INFINITY), .001);
        assertEquals(0, PlaybackMath.clampTarget(0, 10), .001);
        assertEquals(-1, PlaybackMath.bufferedSeekMillis(Double.NaN, 0, 0, 0, 10));
    }
    @Test public void addressesAreNormalizedWithoutLeakingCredentialsOrAcceptingPaths() {
        assertEquals("http://192.168.1.20:9527", ApiClient.normalizeAddress("192.168.1.20"));
        assertEquals("http://192.168.1.20:9530", ApiClient.normalizeAddress("http://192.168.1.20:9530/"));
        assertEquals("https://cinema.local:443", ApiClient.normalizeAddress("https://cinema.local"));
        for (String invalid : new String[]{"", "ftp://192.168.1.20", "http://user:pass@192.168.1.20", "http://192.168.1.20/watch?id=x", "http://192.168.1.20:99999", "http://192.168.1.20/#secret"}) {
            try { ApiClient.normalizeAddress(invalid); fail("Accepted unsafe address: " + invalid); } catch (IllegalArgumentException expected) {}
        }
    }
}
