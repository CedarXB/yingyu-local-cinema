package cn.yingyu.tv;

import android.content.Context;
import android.media.AudioDeviceInfo;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.os.Build;
import android.view.Display;
import android.view.WindowManager;
import java.util.LinkedHashSet;
import java.util.Locale;
import java.util.Set;

/** Read-only diagnostics distinguish manufacturer features from capabilities exposed to apps. */
public final class DeviceInfo {
    private DeviceInfo() {}
    public static String summary(Context context) {
        StringBuilder value = new StringBuilder(Build.MANUFACTURER).append(" ").append(Build.MODEL).append("\nAndroid ").append(Build.VERSION.RELEASE).append("（API ").append(Build.VERSION.SDK_INT).append("）\n");
        try { Display display = ((WindowManager) context.getSystemService(Context.WINDOW_SERVICE)).getDefaultDisplay(); Display.Mode mode = display.getMode(); value.append("当前输出：").append(mode.getPhysicalWidth()).append(" × ").append(mode.getPhysicalHeight()).append(String.format(Locale.US, " · %.1f Hz\n", mode.getRefreshRate())); }
        catch (Exception ignored) {}
        value.append("\n系统报告的 HEVC 解码器：\n");
        boolean hevc = false;
        try { for (MediaCodecInfo codec : new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()) if (!codec.isEncoder()) for (String type : codec.getSupportedTypes()) if (type.equalsIgnoreCase("video/hevc")) { value.append("• ").append(codec.getName()).append("\n"); hevc = true; } } catch (Exception ignored) {}
        if (!hevc) value.append("未报告，可使用服务端 H.264 兼容画质\n");
        Set<String> encodings = new LinkedHashSet<>();
        try { AudioManager audio = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE); for (AudioDeviceInfo device : audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS)) for (int encoding : device.getEncodings()) { String name = encodingName(encoding); if (name != null) encodings.add(name); } } catch (Exception ignored) {}
        value.append("\n系统报告的音频输出编码：\n");
        if (encodings.isEmpty()) value.append("未报告压缩音频输出能力"); else for (String name : encodings) value.append("• ").append(name).append("\n");
        value.append("\n\n原始音频可在播放模式中选择“原文件直连”。实际音效取决于片源、系统解码和音响连接；AAC 兼容模式输出双声道。");
        return value.toString();
    }
    private static String encodingName(int encoding) {
        switch (encoding) {
            case AudioFormat.ENCODING_PCM_16BIT: return "PCM 16-bit";
            case AudioFormat.ENCODING_AC3: return "Dolby Digital / AC-3";
            case AudioFormat.ENCODING_E_AC3: return "Dolby Digital Plus / E-AC-3";
            case AudioFormat.ENCODING_E_AC3_JOC: return "Dolby Digital Plus JOC / Atmos";
            case AudioFormat.ENCODING_DOLBY_TRUEHD: return "Dolby TrueHD";
            case AudioFormat.ENCODING_DTS: return "DTS";
            case AudioFormat.ENCODING_DTS_HD: return "DTS-HD";
            case AudioFormat.ENCODING_AAC_LC: return "AAC";
            default: return null;
        }
    }
}
