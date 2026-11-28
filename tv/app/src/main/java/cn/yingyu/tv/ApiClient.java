package cn.yingyu.tv;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** The private pairing cookie is shared by API and Media3 requests, never by another app. */
public final class ApiClient {
    public static final class ApiException extends IOException {
        public final int status;
        public ApiException(int status, String message) { super(message); this.status = status; }
    }
    private final SharedPreferences prefs;
    public ApiClient(Context context) { prefs = context.getApplicationContext().getSharedPreferences("yingyu_connection", Context.MODE_PRIVATE); }
    public boolean hasServer() { return !baseUrl().isEmpty(); }
    public String baseUrl() { return prefs.getString("server", ""); }
    public String cookie() { return prefs.getString("cookie", ""); }
    public void clearSession() { prefs.edit().remove("cookie").apply(); }

    public void setServer(String input) {
        String address = normalizeAddress(input);
        if (!address.equals(baseUrl())) prefs.edit().putString("server", address).remove("cookie").apply();
    }
    public static String normalizeAddress(String input) {
        if (input == null || input.trim().isEmpty()) throw new IllegalArgumentException("请输入电脑的局域网地址");
        String value = input.trim();
        if (!value.contains("://")) value = "http://" + value;
        try {
            URI uri = new URI(value);
            String scheme = uri.getScheme();
            if (!("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme)) || uri.getHost() == null || uri.getUserInfo() != null || uri.getQuery() != null || uri.getFragment() != null || !(uri.getPath().isEmpty() || uri.getPath().equals("/"))) throw new IllegalArgumentException();
            int port = uri.getPort();
            if (port == -1) port = "https".equalsIgnoreCase(scheme) ? 443 : 9527;
            if (port < 1 || port > 65535) throw new IllegalArgumentException();
            return new URI(scheme.toLowerCase(java.util.Locale.ROOT), null, uri.getHost(), port, null, null, null).toASCIIString();
        } catch (Exception error) { throw new IllegalArgumentException("地址格式不正确，例如 http://192.168.1.10:9527"); }
    }
    public String url(String path) {
        if (!hasServer()) throw new IllegalStateException("请先连接电脑服务");
        if (path == null || !path.startsWith("/") || path.startsWith("//") || path.indexOf('\\') >= 0) throw new IllegalArgumentException("服务资源地址无效");
        return baseUrl() + path;
    }
    public JSONObject get(String path) throws Exception { return request(path, null, false); }
    public JSONObject post(String path, JSONObject body) throws Exception { return request(path, body == null ? new JSONObject() : body, false); }
    public JSONObject pair(String code) throws Exception {
        if (code == null || !code.trim().matches("[0-9]{6}")) throw new ApiException(400, "请输入电脑页面显示的六位配对码");
        return request("/api/auth", new JSONObject().put("code", code.trim()), true);
    }
    private JSONObject request(String path, JSONObject body, boolean pairing) throws Exception {
        String origin = baseUrl();
        HttpURLConnection connection = (HttpURLConnection) new URL(url(path)).openConnection();
        connection.setInstanceFollowRedirects(false);
        connection.setConnectTimeout(6000);
        connection.setReadTimeout(path.equals("/api/playback/close") || path.equals("/api/progress") ? 6000 : path.startsWith("/api/playback/") ? 45000 : 12000);
        connection.setRequestProperty("Accept", "application/json");
        connection.setRequestProperty("User-Agent", "Yingyu-TV/1.0");
        String auth = cookie();
        if (!auth.isEmpty()) connection.setRequestProperty("Cookie", auth);
        try {
            if (body != null) {
                byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setFixedLengthStreamingMode(payload.length);
                try (java.io.OutputStream out = connection.getOutputStream()) { out.write(payload); }
            }
            int status = connection.getResponseCode();
            InputStream stream = status >= 200 && status < 300 ? connection.getInputStream() : connection.getErrorStream();
            String text = "";
            if (stream != null) try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192]; int count;
                while ((count = in.read(buffer)) != -1) { if (out.size() + count > 4 * 1024 * 1024) throw new IOException("服务响应超过上限"); out.write(buffer, 0, count); }
                text = new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
            JSONObject result;
            try { result = text.isEmpty() ? new JSONObject() : new JSONObject(text); }
            catch (Exception error) { throw new ApiException(status, "连接地址不是有效的映屿服务"); }
            if (status < 200 || status >= 300) {
                if (status == 401 && baseUrl().equals(origin)) clearSession();
                throw new ApiException(status, result.optString("error", "服务请求失败（" + status + "）"));
            }
            if (pairing && baseUrl().equals(origin)) {
                String header = connection.getHeaderField("Set-Cookie");
                java.util.regex.Matcher match = java.util.regex.Pattern.compile("(?:^|;\\s*)(cinema_session=[a-f0-9]{64})(?:;|$)").matcher(header == null ? "" : header);
                if (!match.find()) throw new IOException("服务没有返回配对凭证，请重试");
                prefs.edit().putString("cookie", match.group(1)).apply();
            }
            return result;
        } finally { connection.disconnect(); }
    }
}
