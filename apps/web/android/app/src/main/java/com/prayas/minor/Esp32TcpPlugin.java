package com.prayas.minor;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "Esp32Tcp")
public class Esp32TcpPlugin extends Plugin {

    @PluginMethod
    public void readChunk(PluginCall call) {
        String host = call.getString("host", "").trim();
        int port = call.getInt("port", 3333);
        int timeoutMs = call.getInt("timeoutMs", 2500);

        if (host.isEmpty()) {
            call.reject("ESP32 host IP is required.");
            return;
        }

        new Thread(() -> {
            Socket socket = new Socket();
            try {
                socket.connect(new InetSocketAddress(host, port), timeoutMs);
                socket.setSoTimeout(Math.min(1200, timeoutMs));

                InputStream in = socket.getInputStream();
                byte[] buf = new byte[4096];
                StringBuilder sb = new StringBuilder();
                long deadline = System.currentTimeMillis() + Math.min(1200, timeoutMs);

                while (System.currentTimeMillis() < deadline && sb.length() < 16384) {
                    try {
                        int n = in.read(buf);
                        if (n <= 0) break;
                        sb.append(new String(buf, 0, n, StandardCharsets.UTF_8));
                        if (sb.toString().split("\\r?\\n").length >= 8) {
                            break;
                        }
                    } catch (java.net.SocketTimeoutException ste) {
                        break;
                    }
                }

                JSObject ret = new JSObject();
                ret.put("connected", true);
                ret.put("data", sb.toString());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "TCP connection failed");
            } finally {
                try {
                    socket.close();
                } catch (Exception ignored) {
                }
            }
        }).start();
    }
}
