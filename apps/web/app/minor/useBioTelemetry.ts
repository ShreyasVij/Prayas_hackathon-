"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import {
  ESP32ConnectionStatus,
  PhysiologicalMetrics,
  PPGSample,
  ECGSample,
  TimebaseScale,
  FilterMode,
  RecordingFileInfo,
  ECGArrhythmiaResponse,
  PPGHemoglobinResponse,
  MLInferenceMeta,
} from "./types";

interface Esp32TcpPlugin {
  readChunk(options: {
    host: string;
    port: number;
    timeoutMs?: number;
  }): Promise<{ connected: boolean; data: string }>;
}

const Esp32Tcp = registerPlugin<Esp32TcpPlugin>("Esp32Tcp");

export const DEFAULT_ML_BASE_URL =
  "https://interspatial-florentina-nonsecludedly.ngrok-free.dev";
export const ML_WINDOW_SIZE = 187;
export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL || ""
).replace(/\/+$/, "");

function segmentInto187Windows(samples: number[]): number[][] {
  if (samples.length < ML_WINDOW_SIZE) return [];
  const windows: number[][] = [];
  for (let i = 0; i + ML_WINDOW_SIZE <= samples.length; i += ML_WINDOW_SIZE) {
    windows.push(samples.slice(i, i + ML_WINDOW_SIZE));
  }
  return windows;
}

function toFinite(val: unknown): number | null {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function parseClientEsp32Chunk(
  rawText: string,
  sessionStartMs: number,
  ecgOffset: number,
  ppgOffset: number
): { ecg: ECGSample[]; ppg: PPGSample[]; dropped: number } {
  const ecg: ECGSample[] = [];
  const ppg: PPGSample[] = [];
  let dropped = 0;
  const trimmed = rawText.trim();
  if (!trimmed) return { ecg, ppg, dropped };

  const nowIso = new Date().toISOString();
  const relTime = () => Number(((Date.now() - sessionStartMs) / 1000).toFixed(3));

  const pushEcg = (v: number) => {
    const t = relTime();
    ecg.push({
      sampleNumber: ecgOffset + ecg.length + 1,
      timestamp: nowIso,
      time: t,
      label: `${t.toFixed(1)}s`,
      ecg: v,
    });
  };
  const pushPpg = (red: number, ir: number) => {
    const t = relTime();
    ppg.push({
      sampleNumber: ppgOffset + ppg.length + 1,
      timestamp: nowIso,
      time: t,
      label: `${t.toFixed(1)}s`,
      red,
      ir,
    });
  };

  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (typeof item === "number") {
          if (Number.isFinite(item)) pushEcg(item);
          else dropped += 1;
        } else if (item && typeof item === "object") {
          const obj = item as Record<string, unknown>;
          const ecgArr = obj.ecgSamples ?? obj.beats ?? obj.samples;
          if (Array.isArray(ecgArr)) {
            for (const s of ecgArr) {
              const n = toFinite(s);
              if (n !== null) pushEcg(n);
              else dropped += 1;
            }
          } else if (obj.ecg !== undefined || obj.raw_adc !== undefined || obj.adc !== undefined || obj.raw !== undefined) {
            const n = toFinite(obj.ecg ?? obj.raw_adc ?? obj.adc ?? obj.raw);
            if (n !== null) pushEcg(n);
            else dropped += 1;
          }
          const redArr = obj.red_channel ?? obj.ppgRed;
          const irArr = obj.ir_channel ?? obj.ppgIr;
          if (Array.isArray(redArr) && Array.isArray(irArr)) {
            const count = Math.min(redArr.length, irArr.length);
            for (let i = 0; i < count; i++) {
              const r = toFinite(redArr[i]);
              const ir = toFinite(irArr[i]);
              if (r !== null && ir !== null) pushPpg(r, ir);
              else dropped += 1;
            }
          } else if (obj.red !== undefined && obj.ir !== undefined) {
            const r = toFinite(obj.red);
            const ir = toFinite(obj.ir);
            if (r !== null && ir !== null) pushPpg(r, ir);
            else dropped += 1;
          }
        }
      }
      return { ecg, ppg, dropped };
    } catch {
      // fall through to line-based parsing
    }
  }

  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim();
    if (!clean) continue;
    if (clean.includes(",")) {
      const parts = clean.split(",").map(toFinite);
      if (parts.length === 2 && parts[0] !== null && parts[1] !== null) {
        pushPpg(parts[0], parts[1]);
      } else if (parts.length >= 3 && parts[0] !== null && parts[1] !== null && parts[2] !== null) {
        pushEcg(parts[0]);
        pushPpg(parts[1], parts[2]);
      } else {
        dropped += 1;
      }
    } else {
      const n = toFinite(clean);
      if (n !== null) pushEcg(n);
      else dropped += 1;
    }
  }
  return { ecg, ppg, dropped };
}

const CLEAN_METRICS: PhysiologicalMetrics = {
  heartRate: null,
  spo2: null,
  thb: null,
  rrInterval: null,
  samplingRateHz: null,
};

export function useBioTelemetry() {
  const [timebase, setTimebase] = useState<TimebaseScale>("5s");
  const [filterMode, setFilterMode] = useState<FilterMode>("raw");

  // ESP32 Wi-Fi Connection State (starts clean / Disconnected)
  const [connectionStatus, setConnectionStatus] =
    useState<ESP32ConnectionStatus>("Disconnected");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [esp32Host, setEsp32Host] = useState<string>("");
  const [esp32Port, setEsp32Port] = useState<number>(3333);
  const [lastSyncTime, setLastSyncTime] = useState<string>("Not synced");

  // Strictly ECG (AD8232) and PPG (MAX30102/MAX30105) streams — no temperature
  const [rawEcgStream, setRawEcgStream] = useState<ECGSample[]>([]);
  const [rawPpgStream, setRawPpgStream] = useState<PPGSample[]>([]);
  const [droppedSamples, setDroppedSamples] = useState<number>(0);
  const [metrics, setMetrics] = useState<PhysiologicalMetrics>(CLEAN_METRICS);

  // ML Inference & Recordings State
  const [recordings, setRecordings] = useState<RecordingFileInfo[]>([]);
  const [selectedRecording, setSelectedRecording] = useState<string>("");
  const [mlBaseUrl, setMlBaseUrl] = useState<string>(DEFAULT_ML_BASE_URL);
  const [isRunningMl, setIsRunningMl] = useState<boolean>(false);
  const [ecgMlResult, setEcgMlResult] = useState<ECGArrhythmiaResponse | null>(
    null
  );
  const [ppgMlResult, setPpgMlResult] = useState<PPGHemoglobinResponse | null>(
    null
  );
  const [ecgMlError, setEcgMlError] = useState<string | null>(null);
  const [ppgMlError, setPpgMlError] = useState<string | null>(null);
  const [mlMeta, setMlMeta] = useState<MLInferenceMeta | null>(null);
  const [autoSendMl, setAutoSendMl] = useState<boolean>(true);

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastAutoEcgWindowRef = useRef<number>(0);
  const lastAutoPpgWindowRef = useRef<number>(0);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopPolling();
  }, [stopPolling]);

  const applyPpgPredictionToMetrics = useCallback(
    (ppgRes: PPGHemoglobinResponse | null) => {
      if (
        !ppgRes ||
        !Array.isArray(ppgRes.predictions) ||
        ppgRes.predictions.length === 0
      ) {
        return;
      }
      const vals = ppgRes.predictions
        .map((p) => Number(p.hemoglobin_g_dL))
        .filter((v) => Number.isFinite(v));
      if (vals.length === 0) return;
      const avgHb = Number(
        (vals.reduce((a, b) => a + b, 0) / vals.length).toFixed(2)
      );
      setMetrics((prev) => ({
        ...prev,
        thb: avgHb,
      }));
    },
    []
  );

  const applyServerSessionData = useCallback(
    (data: Record<string, unknown>) => {
      if (Array.isArray(data.ecgSamples)) {
        setRawEcgStream(data.ecgSamples as ECGSample[]);
      }
      if (Array.isArray(data.ppgSamples)) {
        setRawPpgStream(data.ppgSamples as PPGSample[]);
      }
      if (typeof data.droppedSamples === "number") {
        setDroppedSamples(data.droppedSamples);
      }
      const m = data.metrics as Record<string, unknown> | undefined;
      if (m) {
        setMetrics({
          heartRate: typeof m.heartRate === "number" ? m.heartRate : null,
          spo2: typeof m.spo2 === "number" ? m.spo2 : null,
          thb: typeof m.thb === "number" ? m.thb : null,
          rrInterval: typeof m.rrInterval === "number" ? m.rrInterval : null,
          samplingRateHz:
            typeof data.samplingRateHz === "number"
              ? data.samplingRateHz
              : null,
        });
      }
      const ml = data.mlPredictions as Record<string, unknown> | undefined;
      if (ml) {
        if (ml.ecgPrediction) {
          setEcgMlResult(ml.ecgPrediction as ECGArrhythmiaResponse);
        }
        if (ml.ppgPrediction) {
          const ppgPred = ml.ppgPrediction as PPGHemoglobinResponse;
          setPpgMlResult(ppgPred);
          applyPpgPredictionToMetrics(ppgPred);
        }
      }
    },
    [applyPpgPredictionToMetrics]
  );

  // Clear all homepage data & start a clean monitoring session
  const resetSession = useCallback(async () => {
    stopPolling();
    setConnectionStatus("Disconnected");
    setConnectionError(null);
    setLastSyncTime("Not synced");
    setRawEcgStream([]);
    setRawPpgStream([]);
    setDroppedSamples(0);
    setMetrics(CLEAN_METRICS);
    setEcgMlResult(null);
    setPpgMlResult(null);
    setEcgMlError(null);
    setPpgMlError(null);
    setMlMeta(null);
    lastAutoEcgWindowRef.current = 0;
    lastAutoPpgWindowRef.current = 0;

    try {
      await fetch(`${API_BASE_URL}/api/esp32`, { method: "DELETE" });
    } catch {
      // Local state already cleared
    }
  }, [stopPolling]);

  // Clear server session on initial mount so every new session starts clean
  useEffect(() => {
    resetSession();
  }, [resetSession]);

  const disconnectEsp32 = useCallback(() => {
    stopPolling();
    setConnectionStatus("Disconnected");
    setConnectionError(null);
  }, [stopPolling]);

  const sessionStartMsRef = useRef<number>(Date.now());
  const ecgCountRef = useRef<number>(0);
  const ppgCountRef = useRef<number>(0);

  // Direct on-device ESP32 collection over phone hotspot/Wi-Fi (HTTP or native TCP)
  const pollEsp32Direct = useCallback(
    async (host: string, port: number): Promise<ESP32ConnectionStatus> => {
      let rawText = "";
      if (host.startsWith("http://") || host.startsWith("https://")) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        try {
          const res = await fetch(host, {
            method: "GET",
            signal: controller.signal,
            cache: "no-store",
          });
          if (!res.ok) {
            throw new Error(`ESP32 HTTP ${res.status}: ${res.statusText}`);
          }
          rawText = await res.text();
        } finally {
          clearTimeout(timer);
        }
      } else if (Capacitor.isNativePlatform()) {
        const res = await Esp32Tcp.readChunk({
          host,
          port,
          timeoutMs: 2500,
        });
        rawText = res.data || "";
      } else {
        // Browser fallback: try HTTP on the specified IP
        const url = `http://${host}${port && port !== 80 ? `:${port}` : ""}`;
        const res = await fetch(url, { method: "GET", cache: "no-store" });
        if (!res.ok) throw new Error(`ESP32 HTTP ${res.status}`);
        rawText = await res.text();
      }

      const parsed = parseClientEsp32Chunk(
        rawText,
        sessionStartMsRef.current,
        ecgCountRef.current,
        ppgCountRef.current
      );

      if (parsed.ecg.length > 0) {
        ecgCountRef.current += parsed.ecg.length;
        setRawEcgStream((prev) => [...prev, ...parsed.ecg].slice(-2000));
      }
      if (parsed.ppg.length > 0) {
        ppgCountRef.current += parsed.ppg.length;
        setRawPpgStream((prev) => [...prev, ...parsed.ppg].slice(-2000));
      }
      if (parsed.dropped > 0) {
        setDroppedSamples((prev) => prev + parsed.dropped);
      }

      const elapsedSec = Math.max(
        0.1,
        (Date.now() - sessionStartMsRef.current) / 1000
      );
      const total = Math.max(ecgCountRef.current, ppgCountRef.current);
      if (total > 0) {
        setMetrics((prev) => ({
          ...prev,
          samplingRateHz: Number((total / elapsedSec).toFixed(1)),
        }));
      }

      return parsed.ecg.length > 0 || parsed.ppg.length > 0
        ? "Receiving Data"
        : "Connected";
    },
    []
  );

  // Real ESP32 Wi-Fi Sync: never simulates success
  const syncWithEsp32 = useCallback(
    async (hostOverride?: string, portOverride?: number) => {
      stopPolling();
      const targetHost = (hostOverride ?? esp32Host).trim();
      const targetPort = portOverride ?? esp32Port;

      setConnectionStatus("Connecting");
      setConnectionError(null);
      sessionStartMsRef.current = Date.now();
      ecgCountRef.current = rawEcgStream.length;
      ppgCountRef.current = rawPpgStream.length;

      // 1. If running in standalone APK (no Next.js backend URL), collect directly on-device
      const useDirectMode = Capacitor.isNativePlatform() && !API_BASE_URL;

      if (useDirectMode) {
        if (!targetHost) {
          setConnectionStatus("Connection Failed");
          setConnectionError(
            "Enter your ESP32 hotspot IP (e.g. 192.168.4.1 or http://192.168.x.x/data) and tap Sync with ESP32."
          );
          return;
        }
        try {
          const st = await pollEsp32Direct(targetHost, targetPort);
          setConnectionStatus(st);
          setLastSyncTime(new Date().toLocaleTimeString());

          pollTimerRef.current = setInterval(async () => {
            try {
              const nextSt = await pollEsp32Direct(targetHost, targetPort);
              setConnectionStatus(nextSt);
              setLastSyncTime(new Date().toLocaleTimeString());
            } catch (err: unknown) {
              setConnectionStatus("Connection Failed");
              setConnectionError(
                err instanceof Error ? err.message : "Lost connection to ESP32."
              );
              stopPolling();
            }
          }, 1000);
          return;
        } catch (err: unknown) {
          setConnectionStatus("Connection Failed");
          setConnectionError(
            err instanceof Error
              ? err.message
              : `Unable to reach ESP32 at ${targetHost}:${targetPort}`
          );
          return;
        }
      }

      // 2. Next.js backend mode (or hosted API_BASE_URL)
      try {
        const res = await fetch(`${API_BASE_URL}/api/esp32/sync`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            host: targetHost || undefined,
            port: targetPort,
          }),
        });

        const json = await res.json();
        const status: ESP32ConnectionStatus =
          json.status || (res.ok ? "Connected" : "Connection Failed");
        setConnectionStatus(status);

        if (json.data) {
          applyServerSessionData(json.data);
        }

        if (!res.ok || status === "Connection Failed") {
          setConnectionError(
            json.error || "Unable to reach ESP32 on local Wi-Fi."
          );
          return;
        }

        setLastSyncTime(new Date().toLocaleTimeString());

        pollTimerRef.current = setInterval(async () => {
          try {
            const pollRes = targetHost
              ? await fetch(`${API_BASE_URL}/api/esp32/sync`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    host: targetHost,
                    port: targetPort,
                    timeoutMs: 1200,
                  }),
                })
              : await fetch(`${API_BASE_URL}/api/esp32`);

            const pollJson = await pollRes.json();
            if (!pollRes.ok) {
              setConnectionStatus("Connection Failed");
              setConnectionError(
                pollJson.error || "Lost Wi-Fi connection to ESP32."
              );
              stopPolling();
              return;
            }
            if (pollJson.data) {
              applyServerSessionData(pollJson.data);
              const nextSt = pollJson.data.status as ESP32ConnectionStatus;
              if (nextSt) setConnectionStatus(nextSt);
              setLastSyncTime(new Date().toLocaleTimeString());
            }
          } catch {
            setConnectionStatus("Connection Failed");
            setConnectionError("Network error polling ESP32 stream.");
            stopPolling();
          }
        }, 1200);
      } catch (err: unknown) {
        setConnectionStatus("Connection Failed");
        setConnectionError(
          err instanceof Error ? err.message : "ESP32 Wi-Fi sync failed."
        );
      }
    },
    [
      esp32Host,
      esp32Port,
      rawEcgStream.length,
      rawPpgStream.length,
      stopPolling,
      pollEsp32Direct,
      applyServerSessionData,
    ]
  );

  // Timebase-sliced ECG & PPG buffers (strictly from real collected data)
  const windowLengthSec = useMemo(() => {
    switch (timebase) {
      case "1s":
        return 1.0;
      case "5s":
        return 5.0;
      case "10s":
        return 10.0;
      default:
        return 5.0;
    }
  }, [timebase]);

  const ecgBuffer = useMemo(() => {
    if (rawEcgStream.length === 0) return [];
    const latestTime = rawEcgStream[rawEcgStream.length - 1].time;
    const minTime = Math.max(0, latestTime - windowLengthSec);
    return rawEcgStream.filter((s) => s.time >= minTime);
  }, [rawEcgStream, windowLengthSec]);

  const ppgBuffer = useMemo(() => {
    if (rawPpgStream.length === 0) return [];
    const latestTime = rawPpgStream[rawPpgStream.length - 1].time;
    const minTime = Math.max(0, latestTime - windowLengthSec);
    return rawPpgStream.filter((s) => s.time >= minTime);
  }, [rawPpgStream, windowLengthSec]);

  // Recordings list (from Wi-Fi collector recordings/)
  const refreshRecordings = useCallback(async () => {
    try {
      const res = await fetch("/api/minor/ml");
      if (!res.ok) return;
      const json = await res.json();
      if (json.success && Array.isArray(json.recordings)) {
        setRecordings(json.recordings);
        if (json.recordings.length > 0) {
          setSelectedRecording((prev) => prev || json.recordings[0].name);
        }
      }
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    refreshRecordings();
  }, [refreshRecordings]);

  // Existing ML processing pipeline (POST /api/minor/ml -> /predict_ecg & /predict_hemoglobin)
  const executeMlRequest = useCallback(
    async (payload: Record<string, unknown>) => {
      setIsRunningMl(true);
      const mode = String(payload.mode || "both");
      if (mode === "ecg" || mode === "both") setEcgMlError(null);
      if (mode === "ppg" || mode === "both") setPpgMlError(null);

      try {
        const res = await fetch(`${API_BASE_URL}/api/minor/ml`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            baseUrl: mlBaseUrl,
          }),
        });

        if (res.status === 404) {
          throw new Error("API_ROUTE_UNAVAILABLE");
        }

        const json = await res.json();
        if (json.ecgResult) setEcgMlResult(json.ecgResult);
        if (json.ppgResult) {
          setPpgMlResult(json.ppgResult);
          applyPpgPredictionToMetrics(json.ppgResult);
        }
        if (json.ecgError) setEcgMlError(json.ecgError);
        if (json.ppgError) setPpgMlError(json.ppgError);
        if (json.meta) setMlMeta(json.meta);
        if (!res.ok && json.error) {
          if (mode === "ecg" || mode === "both") setEcgMlError(json.error);
          if (mode === "ppg" || mode === "both") setPpgMlError(json.error);
        }
      } catch (err: unknown) {
        // Standalone APK fallback: call Ngrok ML endpoints directly if /api/minor/ml is not hosted
        const base = mlBaseUrl.replace(/\/+$/, "");
        const directHeaders = {
          "Content-Type": "application/json",
          Accept: "application/json",
          "ngrok-skip-browser-warning": "true",
        };
        const beats = payload.beats as number[][] | undefined;
        const redChannel = payload.red_channel as number[][] | undefined;
        const irChannel = payload.ir_channel as number[][] | undefined;

        if ((mode === "ecg" || mode === "both") && beats && beats.length > 0) {
          try {
            const r = await fetch(`${base}/predict_ecg`, {
              method: "POST",
              headers: directHeaders,
              body: JSON.stringify({ beats }),
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(data.detail || `HTTP ${r.status}`);
            setEcgMlResult(data);
          } catch (e: unknown) {
            setEcgMlError(e instanceof Error ? e.message : "ECG ML request failed");
          }
        } else if (mode === "ecg" || mode === "both") {
          setEcgMlError(
            err instanceof Error && err.message !== "API_ROUTE_UNAVAILABLE"
              ? err.message
              : "No 187-sample ECG windows available."
          );
        }

        if (
          (mode === "ppg" || mode === "both") &&
          redChannel &&
          irChannel &&
          redChannel.length > 0 &&
          irChannel.length > 0
        ) {
          try {
            const r = await fetch(`${base}/predict_hemoglobin`, {
              method: "POST",
              headers: directHeaders,
              body: JSON.stringify({
                red_channel: redChannel,
                ir_channel: irChannel,
              }),
            });
            const data = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(data.detail || `HTTP ${r.status}`);
            setPpgMlResult(data);
            applyPpgPredictionToMetrics(data);
          } catch (e: unknown) {
            setPpgMlError(e instanceof Error ? e.message : "PPG ML request failed");
          }
        } else if (mode === "ppg" || mode === "both") {
          setPpgMlError("No paired 187-sample Red/IR PPG windows available.");
        }

        setMlMeta({
          source: "direct_ml_api",
          ecgWindowsSent: beats?.length ?? 0,
          ppgWindowsSent: redChannel?.length ?? 0,
        });
      } finally {
        setIsRunningMl(false);
      }
    },
    [mlBaseUrl, applyPpgPredictionToMetrics]
  );

  // Feed live collected ESP32 ECG/PPG streams into the existing ML pipeline
  const runMlOnLiveStream = useCallback(
    async (mode: "ecg" | "ppg" | "both") => {
      const ecgVals = rawEcgStream.map((s) => s.ecg);
      const redVals = rawPpgStream.map((s) => s.red);
      const irVals = rawPpgStream.map((s) => s.ir);

      const beats = segmentInto187Windows(ecgVals);
      const redWindows = segmentInto187Windows(redVals);
      const irWindows = segmentInto187Windows(irVals);
      const pairCount = Math.min(redWindows.length, irWindows.length);

      await executeMlRequest({
        mode,
        beats: beats.length > 0 ? beats : undefined,
        red_channel:
          pairCount > 0 ? redWindows.slice(0, pairCount) : undefined,
        ir_channel: pairCount > 0 ? irWindows.slice(0, pairCount) : undefined,
      });
    },
    [rawEcgStream, rawPpgStream, executeMlRequest]
  );

  // Automatically send newly completed 187-sample ECG/PPG windows to the ML API
  useEffect(() => {
    if (!autoSendMl || isRunningMl) return;
    const ecgWinCount = Math.floor(rawEcgStream.length / ML_WINDOW_SIZE);
    const ppgWinCount = Math.floor(rawPpgStream.length / ML_WINDOW_SIZE);
    const newEcg = ecgWinCount > lastAutoEcgWindowRef.current;
    const newPpg = ppgWinCount > lastAutoPpgWindowRef.current;
    if (!newEcg && !newPpg) return;

    const latestBeat = newEcg
      ? [
          rawEcgStream
            .slice((ecgWinCount - 1) * ML_WINDOW_SIZE, ecgWinCount * ML_WINDOW_SIZE)
            .map((s) => s.ecg),
        ]
      : undefined;
    const latestRed = newPpg
      ? [
          rawPpgStream
            .slice((ppgWinCount - 1) * ML_WINDOW_SIZE, ppgWinCount * ML_WINDOW_SIZE)
            .map((s) => s.red),
        ]
      : undefined;
    const latestIr = newPpg
      ? [
          rawPpgStream
            .slice((ppgWinCount - 1) * ML_WINDOW_SIZE, ppgWinCount * ML_WINDOW_SIZE)
            .map((s) => s.ir),
        ]
      : undefined;

    if (newEcg) lastAutoEcgWindowRef.current = ecgWinCount;
    if (newPpg) lastAutoPpgWindowRef.current = ppgWinCount;

    const mode: "ecg" | "ppg" | "both" =
      newEcg && newPpg ? "both" : newEcg ? "ecg" : "ppg";
    executeMlRequest({
      mode,
      beats: latestBeat,
      red_channel: latestRed,
      ir_channel: latestIr,
    });
  }, [autoSendMl, isRunningMl, rawEcgStream, rawPpgStream, executeMlRequest]);

  const runMlOnRecording = useCallback(
    async (mode: "ecg" | "ppg" | "both", recordingName?: string) => {
      const targetFile = recordingName || selectedRecording;
      if (!targetFile) {
        setEcgMlError("No Wi-Fi collector CSV recording selected.");
        return;
      }
      await executeMlRequest({ mode, recordingFile: targetFile });
    },
    [selectedRecording, executeMlRequest]
  );

  const uploadCsvAndRunMl = useCallback(
    async (file: File, mode: "ecg" | "ppg" | "both") => {
      const text = await file.text();
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) {
        setEcgMlError("Uploaded CSV does not contain enough rows.");
        return;
      }
      const headers = lines[0].split(",").map((h) => h.trim());
      const findIdx = (candidates: string[]) =>
        candidates.map((c) => headers.indexOf(c)).find((idx) => idx !== -1) ?? -1;

      const ecgIdx = findIdx([
        "Raw ADC Value",
        "raw_adc_value",
        "raw_adc",
        "ecg_raw_mv",
        "ecg_filtered_mv",
        "ecg",
      ]);
      const redIdx = findIdx([
        "red_channel",
        "red",
        "Red",
        "ppg_red_raw",
        "ppg_red_filtered",
      ]);
      const irIdx = findIdx([
        "ir_channel",
        "ir",
        "IR",
        "ppg_ir_raw",
        "ppg_ir_filtered",
      ]);

      const ecgSamples: number[] = [];
      const redSamples: number[] = [];
      const irSamples: number[] = [];

      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(",");
        if (ecgIdx !== -1 && cols[ecgIdx] !== undefined) {
          const v = Number(cols[ecgIdx].trim());
          if (Number.isFinite(v)) ecgSamples.push(v);
        }
        if (redIdx !== -1 && irIdx !== -1 && cols[redIdx] && cols[irIdx]) {
          const r = Number(cols[redIdx].trim());
          const ir = Number(cols[irIdx].trim());
          if (Number.isFinite(r) && Number.isFinite(ir)) {
            redSamples.push(r);
            irSamples.push(ir);
          }
        }
      }

      // Also reflect uploaded ECG/PPG into the active streams
      const nowIso = new Date().toISOString();
      if (ecgSamples.length > 0) {
        setRawEcgStream(
          ecgSamples.slice(0, 600).map((val, idx) => {
            const t = Number((idx / 30).toFixed(2));
            return {
              sampleNumber: idx + 1,
              timestamp: nowIso,
              time: t,
              label: `${t.toFixed(1)}s`,
              ecg: val,
            };
          })
        );
      }
      if (redSamples.length > 0 && irSamples.length > 0) {
        const count = Math.min(redSamples.length, irSamples.length, 600);
        setRawPpgStream(
          Array.from({ length: count }, (_, idx) => {
            const t = Number((idx / 30).toFixed(2));
            return {
              sampleNumber: idx + 1,
              timestamp: nowIso,
              time: t,
              label: `${t.toFixed(1)}s`,
              red: redSamples[idx],
              ir: irSamples[idx],
            };
          })
        );
      }

      const beats = segmentInto187Windows(ecgSamples);
      const redWindows = segmentInto187Windows(redSamples);
      const irWindows = segmentInto187Windows(irSamples);
      const pairCount = Math.min(redWindows.length, irWindows.length);

      await executeMlRequest({
        mode,
        beats: beats.length > 0 ? beats : undefined,
        red_channel:
          pairCount > 0 ? redWindows.slice(0, pairCount) : undefined,
        ir_channel: pairCount > 0 ? irWindows.slice(0, pairCount) : undefined,
      });
    },
    [executeMlRequest]
  );

  // CSV Export strictly for ECG & PPG (no temperature)
  const exportTelemetryCsv = useCallback(() => {
    if (rawEcgStream.length === 0 && rawPpgStream.length === 0) return;
    const timestampStr = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `esp32_ecg_ppg_session_${timestampStr}.csv`;

    const headers = [
      "sample_number",
      "timestamp",
      "time_seconds",
      "ecg_raw",
      "ppg_red_raw",
      "ppg_ir_raw",
    ];

    const maxLen = Math.max(rawEcgStream.length, rawPpgStream.length);
    const rows: string[] = [];
    for (let i = 0; i < maxLen; i++) {
      const e = rawEcgStream[i];
      const p = rawPpgStream[i];
      rows.push(
        [
          e?.sampleNumber ?? p?.sampleNumber ?? i + 1,
          e?.timestamp ?? p?.timestamp ?? "",
          e?.time ?? p?.time ?? 0,
          e?.ecg ?? "",
          p?.red ?? "",
          p?.ir ?? "",
        ].join(",")
      );
    }

    const csvContent = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, [rawEcgStream, rawPpgStream]);

  return {
    timebase,
    setTimebase,
    filterMode,
    setFilterMode,
    connectionStatus,
    connectionError,
    esp32Host,
    setEsp32Host,
    esp32Port,
    setEsp32Port,
    lastSyncTime,
    syncWithEsp32,
    disconnectEsp32,
    resetSession,
    metrics,
    rawEcgStream,
    rawPpgStream,
    ecgBuffer,
    ppgBuffer,
    droppedSamples,
    recordings,
    selectedRecording,
    setSelectedRecording,
    mlBaseUrl,
    setMlBaseUrl,
    isRunningMl,
    ecgMlResult,
    ppgMlResult,
    ecgMlError,
    ppgMlError,
    mlMeta,
    refreshRecordings,
    runMlOnLiveStream,
    runMlOnRecording,
    uploadCsvAndRunMl,
    exportTelemetryCsv,
    autoSendMl,
    setAutoSendMl,
  };
}
