"use client";

import React, { useState, useEffect, useMemo } from "react";
import {
  Activity,
  Heart,
  Droplets,
  Wifi,
  WifiOff,
  Download,
  RotateCcw,
  CheckCircle2,
  Clock,
  RefreshCw,
  Upload,
  Play,
  AlertCircle,
  BrainCircuit,
  Sparkles,
  Loader2,
} from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";

import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";

import { useBioTelemetry, ML_WINDOW_SIZE } from "./useBioTelemetry";
import { ESP32ConnectionStatus, TimebaseScale } from "./types";

function getStatusBadgeStyle(status: ESP32ConnectionStatus) {
  switch (status) {
    case "Receiving Data":
      return {
        pill: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300",
        dot: "bg-emerald-500 animate-pulse",
      };
    case "Connected":
      return {
        pill: "border-teal-200 bg-teal-50 text-teal-700 dark:border-teal-800 dark:bg-teal-950/50 dark:text-teal-300",
        dot: "bg-teal-500",
      };
    case "Connecting":
      return {
        pill: "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300",
        dot: "bg-amber-500 animate-ping",
      };
    case "Connection Failed":
      return {
        pill: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300",
        dot: "bg-rose-500",
      };
    case "Disconnected":
    default:
      return {
        pill: "border-slate-200 bg-slate-100 text-zinc-600 dark:border-border dark:bg-muted dark:text-muted-foreground",
        dot: "bg-zinc-400",
      };
  }
}

export default function MinorDashboardPage() {
  const [isMounted, setIsMounted] = useState(false);
  const [mlSourceMode, setMlSourceMode] = useState<
    "live" | "recording" | "upload"
  >("live");
  const [uploadedCsvFile, setUploadedCsvFile] = useState<File | null>(null);

  const {
    timebase,
    setTimebase,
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
  } = useBioTelemetry();

  useEffect(() => {
    setIsMounted(true);
  }, []);

  const statusStyle = getStatusBadgeStyle(connectionStatus);

  const ppgChartData = useMemo(() => {
    return ppgBuffer.map((s) => ({
      time: s.label,
      Red: s.red,
      IR: s.ir,
    }));
  }, [ppgBuffer]);

  const ecgChartData = useMemo(() => {
    return ecgBuffer.map((s) => ({
      time: s.label,
      ECG: s.ecg,
    }));
  }, [ecgBuffer]);

  const ecgWindowsReady = Math.floor(rawEcgStream.length / ML_WINDOW_SIZE);
  const ppgWindowsReady = Math.floor(rawPpgStream.length / ML_WINDOW_SIZE);

  const ecgSummaryLabel = useMemo(() => {
    if (!ecgMlResult) return null;
    if (ecgMlResult.label) return String(ecgMlResult.label);
    if (ecgMlResult.class_name) return String(ecgMlResult.class_name);
    if (ecgMlResult.prediction !== undefined)
      return String(ecgMlResult.prediction);
    if (
      Array.isArray(ecgMlResult.predictions) &&
      ecgMlResult.predictions.length > 0
    ) {
      const first = ecgMlResult.predictions[0];
      if (typeof first === "object" && first !== null) {
        const rec = first as Record<string, unknown>;
        return String(
          rec.label ||
            rec.class_name ||
            rec.class ||
            rec.prediction ||
            JSON.stringify(rec)
        );
      }
      return String(first);
    }
    return "Inference Complete";
  }, [ecgMlResult]);

  const handleRunMl = async (mode: "ecg" | "ppg" | "both") => {
    if (mlSourceMode === "live") {
      await runMlOnLiveStream(mode);
    } else if (mlSourceMode === "recording") {
      await runMlOnRecording(mode);
    } else if (mlSourceMode === "upload" && uploadedCsvFile) {
      await uploadCsvAndRunMl(uploadedCsvFile, mode);
    }
  };

  if (!isMounted) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Activity className="h-8 w-8 text-teal-600" />
          <p className="text-sm font-medium text-muted-foreground">
            Initializing Clean Monitoring Session...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      {/* ──────────────────────────────────────────────────────────────────────────
          1. HEADER & ESP32 WI-FI SYNCHRONISATION BAR
         ────────────────────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-border dark:bg-card">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-foreground sm:text-2xl">
                ESP32 ECG &amp; PPG Telemetry Monitor
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${statusStyle.pill}`}
              >
                <span className={`h-2 w-2 rounded-full ${statusStyle.dot}`} />
                {connectionStatus}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              AD8232 ECG &amp; MAX30102/MAX30105 PPG (Red + IR) · Real-Time Wi-Fi Acquisition &amp; 187-Sample ML Pipeline
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={resetSession}
              className="h-9 gap-1.5 text-xs"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Clear / New Session</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={exportTelemetryCsv}
              disabled={rawEcgStream.length === 0 && rawPpgStream.length === 0}
              className="h-9 gap-1.5 text-xs"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export ECG/PPG CSV</span>
            </Button>
          </div>
        </div>

        {/* Prominent Sync with ESP32 Wi-Fi Controls */}
        <div className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 dark:border-border dark:bg-muted/20 lg:flex-row lg:items-center">
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex-1">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                ESP32 Wi-Fi IP / Endpoint (Optional for mDNS / Push)
              </label>
              <input
                type="text"
                value={esp32Host}
                onChange={(e) => setEsp32Host(e.target.value)}
                placeholder="e.g. 192.168.1.45 or http://192.168.1.45/data"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground"
              />
            </div>

            <div className="w-full sm:w-28">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                TCP Port
              </label>
              <input
                type="number"
                value={esp32Port}
                onChange={(e) => setEsp32Port(Number(e.target.value) || 3333)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1 lg:pt-4">
            <Button
              type="button"
              onClick={() => syncWithEsp32()}
              disabled={connectionStatus === "Connecting"}
              className="h-9 gap-2 bg-teal-600 px-4 text-xs font-semibold text-white hover:bg-teal-700"
            >
              {connectionStatus === "Connecting" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wifi className="h-4 w-4" />
              )}
              <span>
                {connectionStatus === "Connecting"
                  ? "Connecting..."
                  : "Sync with ESP32"}
              </span>
            </Button>

            {(connectionStatus === "Connected" ||
              connectionStatus === "Receiving Data") && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={disconnectEsp32}
                className="h-9 gap-1.5 text-xs text-rose-600 border-rose-200 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/30"
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </Button>
            )}
          </div>
        </div>

        {connectionError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{connectionError}</span>
          </div>
        )}
      </div>

      {/* ──────────────────────────────────────────────────────────────────────────
          2. ECG & PPG SESSION SUMMARY CARDS (CLEAN EMPTY STATE UNTIL DATA ARRIVES)
         ────────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: ECG Stream Status */}
        <Card className="border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">
                ECG (AD8232) Samples
              </span>
              <Heart className="h-4 w-4 text-rose-500" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-zinc-900 dark:text-foreground">
              {rawEcgStream.length > 0 ? rawEcgStream.length : "—"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {ecgWindowsReady > 0
                ? `${ecgWindowsReady} × 187-sample beat windows ready`
                : `Needs ${ML_WINDOW_SIZE} samples per window`}
            </p>
          </CardContent>
        </Card>

        {/* Card 2: PPG Stream Status */}
        <Card className="border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">
                PPG (MAX30102/105) Red + IR
              </span>
              <Activity className="h-4 w-4 text-teal-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-zinc-900 dark:text-foreground">
              {rawPpgStream.length > 0 ? rawPpgStream.length : "—"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {ppgWindowsReady > 0
                ? `${ppgWindowsReady} × 187-sample Red/IR windows ready`
                : `Needs ${ML_WINDOW_SIZE} paired samples`}
            </p>
          </CardContent>
        </Card>

        {/* Card 3: Total Hemoglobin (PPG ML Output) */}
        <Card className="border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">
                Estimated Hemoglobin (tHb)
              </span>
              <Droplets className="h-4 w-4 text-teal-600" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-zinc-900 dark:text-foreground">
              {metrics.thb !== null ? `${metrics.thb} g/dL` : "—"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {metrics.thb !== null
                ? "From PPG /predict_hemoglobin"
                : "Awaiting PPG ML inference"}
            </p>
          </CardContent>
        </Card>

        {/* Card 4: Sampling & Packet Validation */}
        <Card className="border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-muted-foreground">
                Stream Rate &amp; Validation
              </span>
              <Clock className="h-4 w-4 text-indigo-500" />
            </div>
            <p className="mt-2 text-2xl font-extrabold text-zinc-900 dark:text-foreground">
              {metrics.samplingRateHz !== null
                ? `${metrics.samplingRateHz} Hz`
                : "—"}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Dropped/Invalid: {droppedSamples} · Sync: {lastSyncTime}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* ──────────────────────────────────────────────────────────────────────────
          3. RAW ECG & PPG WAVEFORM CHARTS (NO DUMMY WAVEFORMS)
         ────────────────────────────────────────────────────────────────────────── */}
      <Card className="border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
        <CardHeader className="pb-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base font-bold text-zinc-900 dark:text-foreground">
                Raw ECG &amp; PPG Signal Streams
              </CardTitle>
              <CardDescription className="text-xs text-muted-foreground">
                Live waveforms populated strictly from ESP32 Wi-Fi packets or loaded CSV recordings
              </CardDescription>
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-border dark:bg-muted/30">
              {(["1s", "5s", "10s"] as TimebaseScale[]).map((tb) => (
                <button
                  key={tb}
                  type="button"
                  onClick={() => setTimebase(tb)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                    timebase === tb
                      ? "bg-white text-zinc-900 shadow-xs dark:bg-card dark:text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {tb}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 pt-0">
          {/* Graph 1: PPG (MAX30102/MAX30105) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-teal-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-foreground">
                  MAX30102 / MAX30105 PPG (Red &amp; IR Channels)
                </h3>
              </div>
              <span className="text-[11px] text-muted-foreground">
                {ppgChartData.length} points in window
              </span>
            </div>

            <div className="h-56 w-full rounded-xl border border-slate-100 bg-slate-50/40 p-2 dark:border-border dark:bg-muted/10">
              {ppgChartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  No PPG data received yet. Sync with ESP32 or load a PPG CSV.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={ppgChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="Red"
                      stroke="#f43f5e"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="IR"
                      stroke="#0d9488"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Graph 2: ECG (AD8232) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-indigo-600" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-foreground">
                  AD8232 ECG (Raw Signal Stream)
                </h3>
              </div>
              <span className="text-[11px] text-muted-foreground">
                {ecgChartData.length} points in window
              </span>
            </div>

            <div className="h-56 w-full rounded-xl border border-slate-100 bg-slate-50/40 p-2 dark:border-border dark:bg-muted/10">
              {ecgChartData.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-muted-foreground">
                  No ECG data received yet. Sync with ESP32 or load an ECG CSV.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={ecgChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="time" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
                    <Tooltip />
                    <Line
                      type="monotone"
                      dataKey="ECG"
                      stroke="#4f46e5"
                      strokeWidth={1.8}
                      dot={false}
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ──────────────────────────────────────────────────────────────────────────
          4. EXISTING ML PROCESSING PIPELINE (187-SAMPLE WINDOWING -> NGROK APIS)
         ────────────────────────────────────────────────────────────────────────── */}
      <Card className="border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
        <CardHeader className="pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400">
                <BrainCircuit className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-base font-bold text-zinc-900 dark:text-foreground">
                  ECG &amp; PPG ML Processing Pipeline
                </CardTitle>
                <CardDescription className="text-xs text-muted-foreground">
                  Feeds validated 187-sample windows into POST /predict_ecg and POST /predict_hemoglobin
                </CardDescription>
              </div>
            </div>

            {mlMeta && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {mlMeta.ecgWindowsSent ? `${mlMeta.ecgWindowsSent}×187 ECG` : ""}
                {mlMeta.ecgWindowsSent && mlMeta.ppgWindowsSent ? " · " : ""}
                {mlMeta.ppgWindowsSent ? `${mlMeta.ppgWindowsSent}×187 PPG` : ""}
              </span>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-0">
          <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-border dark:bg-muted/20 lg:grid-cols-12">
            {/* Source Selection */}
            <div className="space-y-2 lg:col-span-5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Data Input for ML Pipeline
              </label>
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    { id: "live", label: "Live ESP32 Stream" },
                    { id: "recording", label: "Wi-Fi Collector CSV" },
                    { id: "upload", label: "Upload CSV" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMlSourceMode(tab.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      mlSourceMode === tab.id
                        ? "bg-teal-600 text-white shadow-xs"
                        : "bg-white text-zinc-600 border border-slate-200 hover:bg-slate-100 dark:bg-card dark:border-border dark:text-zinc-300"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {mlSourceMode === "live" && (
                <p className="pt-1 text-xs text-muted-foreground">
                  Live buffer: {rawEcgStream.length} ECG ({ecgWindowsReady}×187) ·{" "}
                  {rawPpgStream.length} PPG ({ppgWindowsReady}×187)
                </p>
              )}

              {mlSourceMode === "recording" && (
                <div className="flex items-center gap-2 pt-1">
                  <select
                    value={selectedRecording}
                    onChange={(e) => setSelectedRecording(e.target.value)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground"
                  >
                    {recordings.length === 0 ? (
                      <option value="">No CSV recordings found</option>
                    ) : (
                      recordings.map((rec) => (
                        <option key={rec.name} value={rec.name}>
                          {rec.name} ({rec.sampleCount} samples · {rec.windowCount}×187)
                        </option>
                      ))
                    )}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={refreshRecordings}
                    className="h-8 px-2.5 text-xs"
                    title="Refresh recordings"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}

              {mlSourceMode === "upload" && (
                <div className="pt-1">
                  <label className="flex cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs text-zinc-600 hover:border-teal-500 dark:border-border dark:bg-background dark:text-muted-foreground">
                    <span className="flex items-center gap-2 truncate">
                      <Upload className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                      <span className="truncate">
                        {uploadedCsvFile
                          ? uploadedCsvFile.name
                          : "Choose ECG/PPG CSV"}
                      </span>
                    </span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={(e) =>
                        setUploadedCsvFile(e.target.files?.[0] ?? null)
                      }
                    />
                  </label>
                </div>
              )}
            </div>

            {/* ML Base URL */}
            <div className="space-y-2 lg:col-span-4">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Ngrok ML API Base URL
              </label>
              <input
                type="url"
                value={mlBaseUrl}
                onChange={(e) => setMlBaseUrl(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-mono text-zinc-800 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground"
              />
              <p className="text-[11px] text-muted-foreground">
                Routes to <code>/predict_ecg</code> &amp;{" "}
                <code>/predict_hemoglobin</code>
              </p>
            </div>

            {/* Run Buttons */}
            <div className="flex flex-col justify-end gap-2 lg:col-span-3">
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    isRunningMl ||
                    (mlSourceMode === "live" && ecgWindowsReady === 0) ||
                    (mlSourceMode === "recording" && !selectedRecording) ||
                    (mlSourceMode === "upload" && !uploadedCsvFile)
                  }
                  onClick={() => handleRunMl("ecg")}
                  className="flex-1 h-8 gap-1.5 bg-rose-600 text-xs text-white hover:bg-rose-700"
                >
                  <Play className="h-3 w-3" />
                  <span>ECG ML</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={
                    isRunningMl ||
                    (mlSourceMode === "live" && ppgWindowsReady === 0) ||
                    (mlSourceMode === "recording" && !selectedRecording) ||
                    (mlSourceMode === "upload" && !uploadedCsvFile)
                  }
                  onClick={() => handleRunMl("ppg")}
                  className="flex-1 h-8 gap-1.5 bg-teal-600 text-xs text-white hover:bg-teal-700"
                >
                  <Play className="h-3 w-3" />
                  <span>PPG ML</span>
                </Button>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={
                  isRunningMl ||
                  (mlSourceMode === "live" &&
                    ecgWindowsReady === 0 &&
                    ppgWindowsReady === 0) ||
                  (mlSourceMode === "recording" && !selectedRecording) ||
                  (mlSourceMode === "upload" && !uploadedCsvFile)
                }
                onClick={() => handleRunMl("both")}
                className="h-8 w-full gap-1.5 text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5 text-teal-600" />
                <span>
                  {isRunningMl ? "Running Inference..." : "Run Both Models"}
                </span>
              </Button>
            </div>
          </div>

          {/* Results Grid */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* ECG Arrhythmia Output */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 dark:border-border dark:bg-muted/10">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Heart className="h-4 w-4 text-rose-500" />
                  <h4 className="text-sm font-bold text-zinc-900 dark:text-foreground">
                    ECG Arrhythmia Classifier (POST /predict_ecg)
                  </h4>
                </div>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-muted dark:text-muted-foreground">
                  187 samples / beat
                </span>
              </div>

              {ecgMlError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-all">{ecgMlError}</span>
                </div>
              )}

              {!ecgMlError && !ecgMlResult && (
                <p className="text-xs text-muted-foreground">
                  No ECG ML output yet. Collect at least 187 ECG samples or load a CSV to run inference.
                </p>
              )}

              {ecgMlResult && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-white p-3 dark:border-border dark:bg-card">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Classification Output
                      </p>
                      <p className="text-base font-extrabold text-zinc-900 dark:text-foreground">
                        {ecgSummaryLabel}
                      </p>
                    </div>
                  </div>
                  <details className="text-[11px] text-muted-foreground">
                    <summary className="cursor-pointer font-semibold hover:text-foreground">
                      View raw JSON response
                    </summary>
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-zinc-950 p-2.5 text-[11px] text-emerald-300">
                      {JSON.stringify(ecgMlResult, null, 2)}
                    </pre>
                  </details>
                </div>
              )}
            </div>

            {/* PPG Hemoglobin Output */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4 dark:border-border dark:bg-muted/10">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Droplets className="h-4 w-4 text-teal-600" />
                  <h4 className="text-sm font-bold text-zinc-900 dark:text-foreground">
                    PPG Hemoglobin Estimation (POST /predict_hemoglobin)
                  </h4>
                </div>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-muted dark:text-muted-foreground">
                  Red + IR (187 each)
                </span>
              </div>

              {ppgMlError && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="break-all">{ppgMlError}</span>
                </div>
              )}

              {!ppgMlError && !ppgMlResult && (
                <p className="text-xs text-muted-foreground">
                  No PPG ML output yet. Collect at least 187 paired Red/IR samples or load a PPG CSV to estimate Hemoglobin.
                </p>
              )}

              {ppgMlResult && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-lg border border-slate-100 bg-white p-3 dark:border-border dark:bg-card">
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Estimated Hemoglobin (tHb)
                      </p>
                      <p className="text-xl font-extrabold text-teal-700 dark:text-teal-400">
                        {Array.isArray(ppgMlResult.predictions) &&
                        ppgMlResult.predictions[0]
                          ? `${ppgMlResult.predictions[0].hemoglobin_g_dL} ${
                              ppgMlResult.predictions[0].unit || "g/dL"
                            }`
                          : "—"}
                      </p>
                    </div>
                  </div>
                  <details className="text-[11px] text-muted-foreground">
                    <summary className="cursor-pointer font-semibold hover:text-foreground">
                      View raw JSON response
                    </summary>
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-zinc-950 p-2.5 text-[11px] text-emerald-300">
                      {JSON.stringify(ppgMlResult, null, 2)}
                    </pre>
                  </details>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
