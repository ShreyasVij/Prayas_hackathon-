"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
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

  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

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

  // Real ESP32 Wi-Fi Sync: never simulates success
  const syncWithEsp32 = useCallback(
    async (hostOverride?: string, portOverride?: number) => {
      stopPolling();
      const targetHost = (hostOverride ?? esp32Host).trim();
      const targetPort = portOverride ?? esp32Port;

      setConnectionStatus("Connecting");
      setConnectionError(null);

      try {
        const res = await fetch("/api/esp32/sync", {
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

        // Start continuous Wi-Fi packet polling while connected
        pollTimerRef.current = setInterval(async () => {
          try {
            const pollRes = targetHost
              ? await fetch("/api/esp32/sync", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    host: targetHost,
                    port: targetPort,
                    timeoutMs: 1200,
                  }),
                })
              : await fetch("/api/esp32");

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
    [esp32Host, esp32Port, stopPolling, applyServerSessionData]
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
  };
}
