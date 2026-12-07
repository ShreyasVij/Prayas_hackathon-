import { NextRequest, NextResponse } from "next/server";
import net from "net";
import {
  getEsp32Session,
  ingestRawEsp32Payload,
  setEsp32ConnectionState,
} from "../store";

function probeTcpEsp32(
  host: string,
  port: number,
  timeoutMs: number
): Promise<{
  connected: boolean;
  rawChunk: string;
  error?: string;
}> {
  return new Promise((resolve) => {
    let settled = false;
    let buffer = "";
    let connected = false;

    const finish = (result: { connected: boolean; rawChunk: string; error?: string }) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(result);
    };

    const socket = net.createConnection({ host, port });
    socket.setTimeout(timeoutMs);

    socket.on("connect", () => {
      connected = true;
      // Wait briefly for ESP32 to stream data, then resolve
      setTimeout(() => {
        finish({ connected: true, rawChunk: buffer });
      }, Math.min(1200, timeoutMs));
    });

    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf-8");
      if (buffer.split(/\r?\n/).length >= 5) {
        finish({ connected: true, rawChunk: buffer });
      }
    });

    socket.on("timeout", () => {
      if (connected) {
        finish({ connected: true, rawChunk: buffer });
      } else {
        finish({
          connected: false,
          rawChunk: "",
          error: `Connection timed out reaching ${host}:${port}`,
        });
      }
    });

    socket.on("error", (err: Error) => {
      finish({
        connected: false,
        rawChunk: "",
        error: err.message || `Failed to connect to ${host}:${port}`,
      });
    });
  });
}

async function probeHttpEsp32(
  url: string,
  timeoutMs: number
): Promise<{
  connected: boolean;
  rawBody: string;
  error?: string;
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) {
      return {
        connected: false,
        rawBody: "",
        error: `ESP32 HTTP ${res.status}: ${res.statusText}`,
      };
    }
    return { connected: true, rawBody: text };
  } catch (err: unknown) {
    const msg =
      err instanceof Error ? err.message : `HTTP request to ${url} failed`;
    return { connected: false, rawBody: "", error: msg };
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawHost = typeof body.host === "string" ? body.host.trim() : "";
    const port = Number(body.port) > 0 ? Number(body.port) : 3333;
    const protocol: "auto" | "tcp" | "http" = body.protocol || "auto";
    const timeoutMs = Number(body.timeoutMs) > 0 ? Number(body.timeoutMs) : 2500;

    setEsp32ConnectionState("Connecting", {
      host: rawHost || null,
      port: rawHost ? port : null,
      error: null,
    });

    // 1. If explicit HTTP URL or protocol=http
    if (
      rawHost &&
      (protocol === "http" ||
        rawHost.startsWith("http://") ||
        rawHost.startsWith("https://"))
    ) {
      const targetUrl = rawHost.startsWith("http")
        ? rawHost
        : `http://${rawHost}:${port}`;
      const httpProbe = await probeHttpEsp32(targetUrl, timeoutMs);

      if (!httpProbe.connected) {
        const failed = setEsp32ConnectionState("Connection Failed", {
          host: rawHost,
          port,
          error: httpProbe.error || "ESP32 HTTP unreachable",
        });
        return NextResponse.json(
          {
            success: false,
            status: "Connection Failed",
            error: failed.lastError,
            data: failed,
          },
          { status: 502 }
        );
      }

      const stats = ingestRawEsp32Payload(httpProbe.rawBody);
      const nextStatus =
        stats.ecgAdded > 0 || stats.ppgAdded > 0
          ? "Receiving Data"
          : "Connected";
      const updated = setEsp32ConnectionState(nextStatus, {
        host: rawHost,
        port,
        error: null,
      });

      return NextResponse.json({
        success: true,
        status: updated.status,
        stats,
        data: updated,
      });
    }

    // 2. TCP connection to explicit host or local mDNS discovery
    const candidateHosts = rawHost
      ? [rawHost]
      : ["esp32.local", "esp32-ecg.local"];

    let lastError = "No ESP32 device found on local Wi-Fi.";
    for (const candidate of candidateHosts) {
      const tcpProbe = await probeTcpEsp32(candidate, port, timeoutMs);
      if (tcpProbe.connected) {
        const stats = tcpProbe.rawChunk
          ? ingestRawEsp32Payload(tcpProbe.rawChunk)
          : { ecgAdded: 0, ppgAdded: 0, dropped: 0 };

        const nextStatus =
          stats.ecgAdded > 0 || stats.ppgAdded > 0
            ? "Receiving Data"
            : "Connected";

        const updated = setEsp32ConnectionState(nextStatus, {
          host: candidate,
          port,
          error: null,
        });

        return NextResponse.json({
          success: true,
          status: updated.status,
          stats,
          data: updated,
        });
      }
      if (tcpProbe.error) lastError = tcpProbe.error;
    }

    // 3. If no host was specified, also check if an ESP32 pushed to /api/esp32 in the last 10s
    if (!rawHost) {
      const current = getEsp32Session();
      if (
        current.timestamp &&
        Date.now() - new Date(current.timestamp).getTime() <= 10_000 &&
        (current.totalEcgSamples > 0 || current.totalPpgSamples > 0)
      ) {
        const updated = setEsp32ConnectionState("Receiving Data", {
          error: null,
        });
        return NextResponse.json({
          success: true,
          status: updated.status,
          data: updated,
        });
      }
    }

    const failed = setEsp32ConnectionState("Connection Failed", {
      host: rawHost || null,
      port: rawHost ? port : null,
      error: rawHost
        ? lastError
        : "No ESP32 IP specified and no ESP32 responded on local Wi-Fi (esp32.local / active stream). Enter your ESP32 IP address and retry.",
    });

    return NextResponse.json(
      {
        success: false,
        status: "Connection Failed",
        error: failed.lastError,
        data: failed,
      },
      { status: 502 }
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "ESP32 Wi-Fi sync failed";
    const failed = setEsp32ConnectionState("Connection Failed", {
      error: message,
    });
    return NextResponse.json(
      {
        success: false,
        status: "Connection Failed",
        error: message,
        data: failed,
      },
      { status: 500 }
    );
  }
}
