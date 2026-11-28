package cn.yingyu.tv;

import android.content.Context;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.Looper;
import org.json.JSONObject;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

public final class ServerDiscovery {
    public interface Callback { void onResult(List<String> servers); }
    private ServerDiscovery() {}
    public static void discover(Context context, Callback callback) {
        Context app = context.getApplicationContext();
        new Thread(() -> {
            Set<String> found = new LinkedHashSet<>();
            WifiManager.MulticastLock lock = null;
            try {
                WifiManager wifi = (WifiManager) app.getSystemService(Context.WIFI_SERVICE);
                if (wifi != null) { lock = wifi.createMulticastLock("yingyu-discovery"); lock.setReferenceCounted(false); lock.acquire(); }
                Set<InetAddress> targets = new LinkedHashSet<>();
                targets.add(InetAddress.getByName("255.255.255.255"));
                for (NetworkInterface network : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                    if (!network.isUp() || network.isLoopback()) continue;
                    for (InterfaceAddress address : network.getInterfaceAddresses()) if (address.getBroadcast() != null) targets.add(address.getBroadcast());
                }
                byte[] query = "{\"service\":\"yingyu-discover\",\"version\":1}".getBytes(StandardCharsets.UTF_8);
                try (DatagramSocket socket = new DatagramSocket()) {
                    socket.setBroadcast(true); socket.setSoTimeout(250);
                    long deadline = android.os.SystemClock.elapsedRealtime() + 3500;
                    long nextSend = 0;
                    while (android.os.SystemClock.elapsedRealtime() < deadline) {
                        long now = android.os.SystemClock.elapsedRealtime();
                        if (now >= nextSend) {
                            for (InetAddress target : targets) try { socket.send(new DatagramPacket(query, query.length, target, 9526)); } catch (Exception ignored) {}
                            nextSend = now + 1000;
                        }
                        DatagramPacket packet = new DatagramPacket(new byte[2048], 2048);
                        try { socket.receive(packet); } catch (SocketTimeoutException ignored) { continue; }
                        try {
                            JSONObject reply = new JSONObject(new String(packet.getData(), packet.getOffset(), packet.getLength(), StandardCharsets.UTF_8));
                            int port = reply.optInt("port", 0);
                            if (!reply.optString("service").equals("yingyu-local-cinema") || reply.optInt("version") != 1 || port < 1 || port > 65535) continue;
                            String host = packet.getAddress().getHostAddress();
                            if (host != null && !packet.getAddress().isAnyLocalAddress() && !packet.getAddress().isMulticastAddress()) found.add("http://" + host + ":" + port);
                        } catch (Exception ignored) {}
                    }
                }
            } catch (Exception ignored) {
                // Manual address entry remains available on networks which block broadcasts.
            } finally { if (lock != null && lock.isHeld()) lock.release(); }
            List<String> result = new ArrayList<>(found);
            new Handler(Looper.getMainLooper()).post(() -> callback.onResult(result));
        }, "yingyu-discovery").start();
    }
}
