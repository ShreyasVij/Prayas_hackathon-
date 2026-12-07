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
    autoSendMl,
    setAutoSendMl,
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
    <div className="mx-auto w-full max-w-7xl min-w-0 space-y-4 px-3 py-3 sm:space-y-6 sm:px-6 sm:py-6 lg:px-8">
      {/* ──────────────────────────────────────────────────────────────────────────
          1. HEADER & ESP32 WI-FI SYNCHRONISATION BAR
         ────────────────────────────────────────────────────────────────────────── */}
      <div className="flex flex-col gap-3.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm dark:border-border dark:bg-card sm:gap-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 sm:justify-start">
              <h1 className="text-lg font-bold tracking-tight text-zinc-900 dark:text-foreground sm:text-2xl">
                Medora · ECG &amp; PPG
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold sm:px-3 sm:text-xs ${statusStyle.pill}`}
              >
                <span className={`h-2 w-2 rounded-full ${statusStyle.dot}`} />
                {connectionStatus}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground sm:text-xs">
              AD8232 ECG &amp; MAX30102/105 PPG (Red + IR) · Wi-Fi &amp; 187-Sample ML
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
            <Button
              type="button"
              variant="outline"
              onClick={resetSession}
              className="min-h-[44px] gap-1.5 px-3 text-xs font-semibold sm:min-h-[38px]"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">New Session</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              onClick={exportTelemetryCsv}
              disabled={rawEcgStream.length === 0 && rawPpgStream.length === 0}
              className="min-h-[44px] gap-1.5 px-3 text-xs font-semibold sm:min-h-[38px]"
            >
              <Download className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">Export CSV</span>
            </Button>
          </div>
        </div>

        {/* Prominent Sync with ESP32 Wi-Fi Controls */}
        <div className="flex flex-col gap-3 rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-border dark:bg-muted/20 sm:p-3.5 lg:flex-row lg:items-end">
          <div className="grid flex-1 grid-cols-1 gap-2.5 sm:grid-cols-4">
            <div className="min-w-0 sm:col-span-3">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                ESP32 Wi-Fi IP / Endpoint
              </label>
              <input
                type="text"
                value={esp32Host}
                onChange={(e) => setEsp32Host(e.target.value)}
                placeholder="e.g. 192.168.1.45 or http://192.168.1.45/data"
                className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground sm:min-h-[38px] sm:text-xs"
              />
            </div>

            <div className="min-w-0 sm:col-span-1">
              <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                TCP Port
              </label>
              <input
                type="number"
                inputMode="numeric"
                value={esp32Port}
                onChange={(e) => setEsp32Port(Number(e.target.value) || 3333)}
                className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono text-zinc-900 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground sm:min-h-[38px] sm:text-xs"
              />
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="button"
              onClick={() => syncWithEsp32()}
              disabled={connectionStatus === "Connecting"}
              className="min-h-[46px] w-full gap-2 bg-teal-600 px-5 text-sm font-semibold text-white hover:bg-teal-700 sm:min-h-[38px] sm:w-auto sm:text-xs"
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
                onClick={disconnectEsp32}
                className="min-h-[44px] w-full gap-1.5 border-rose-200 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:border-rose-900 dark:hover:bg-rose-950/30 sm:min-h-[38px] sm:w-auto"
              >
                <WifiOff className="h-3.5 w-3.5" />
                <span>Disconnect</span>
              </Button>
            )}
          </div>
        </div>

        {connectionError && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-words">{connectionError}</span>
          </div>
        )}
      </div>

      {/* ──────────────────────────────────────────────────────────────────────────
          2. ECG & PPG SESSION SUMMARY CARDS (2x2 COMPACT GRID ON MOBILE)
         ────────────────────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 gap-2.5 sm:gap-4 lg:grid-cols-4">
        {/* Card 1: ECG Stream Status */}
        <Card className="min-w-0 border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-semibold text-muted-foreground sm:text-xs">
                ECG (AD8232)
              </span>
              <Heart className="h-3.5 w-3.5 shrink-0 text-rose-500 sm:h-4 sm:w-4" />
            </div>
            <p className="mt-1.5 text-xl font-extrabold text-zinc-900 dark:text-foreground sm:mt-2 sm:text-2xl">
              {rawEcgStream.length > 0 ? rawEcgStream.length : "—"}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground sm:text-[11px]">
              {ecgWindowsReady > 0
                ? `${ecgWindowsReady}×187 beat windows`
                : `Needs ${ML_WINDOW_SIZE} samples`}
            </p>
          </CardContent>
        </Card>

        {/* Card 2: PPG Stream Status */}
        <Card className="min-w-0 border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-semibold text-muted-foreground sm:text-xs">
                PPG (Red + IR)
              </span>
              <Activity className="h-3.5 w-3.5 shrink-0 text-teal-600 sm:h-4 sm:w-4" />
            </div>
            <p className="mt-1.5 text-xl font-extrabold text-zinc-900 dark:text-foreground sm:mt-2 sm:text-2xl">
              {rawPpgStream.length > 0 ? rawPpgStream.length : "—"}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground sm:text-[11px]">
              {ppgWindowsReady > 0
                ? `${ppgWindowsReady}×187 Red/IR`
                : `Needs ${ML_WINDOW_SIZE} pairs`}
            </p>
          </CardContent>
        </Card>

        {/* Card 3: Total Hemoglobin (PPG ML Output) */}
        <Card className="min-w-0 border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-semibold text-muted-foreground sm:text-xs">
                Hemoglobin (tHb)
              </span>
              <Droplets className="h-3.5 w-3.5 shrink-0 text-teal-600 sm:h-4 sm:w-4" />
            </div>
            <p className="mt-1.5 text-xl font-extrabold text-zinc-900 dark:text-foreground sm:mt-2 sm:text-2xl">
              {metrics.thb !== null ? `${metrics.thb} g/dL` : "—"}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground sm:text-[11px]">
              {metrics.thb !== null ? "PPG ML Output" : "Awaiting PPG ML"}
            </p>
          </CardContent>
        </Card>

        {/* Card 4: Sampling & Packet Validation */}
        <Card className="min-w-0 border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
          <CardContent className="p-3 sm:p-4">
            <div className="flex items-center justify-between gap-1">
              <span className="truncate text-[11px] font-semibold text-muted-foreground sm:text-xs">
                Stream Rate
              </span>
              <Clock className="h-3.5 w-3.5 shrink-0 text-indigo-500 sm:h-4 sm:w-4" />
            </div>
            <p className="mt-1.5 text-xl font-extrabold text-zinc-900 dark:text-foreground sm:mt-2 sm:text-2xl">
              {metrics.samplingRateHz !== null
                ? `${metrics.samplingRateHz} Hz`
                : "—"}
            </p>
            <p className="mt-0.5 truncate text-[10px] text-muted-foreground sm:text-[11px]">
              Drop: {droppedSamples} · {lastSyncTime}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* ──────────────────────────────────────────────────────────────────────────
          3. RAW ECG & PPG WAVEFORM CHARTS (MOBILE-RESPONSIVE)
         ────────────────────────────────────────────────────────────────────────── */}
      <Card className="min-w-0 border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
        <CardHeader className="p-3.5 pb-2.5 sm:p-6 sm:pb-3">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <CardTitle className="text-sm font-bold text-zinc-900 dark:text-foreground sm:text-base">
                Raw ECG &amp; PPG Signal Streams
              </CardTitle>
              <CardDescription className="text-[11px] text-muted-foreground sm:text-xs">
                Live waveforms from ESP32 Wi-Fi packets or loaded CSVs
              </CardDescription>
            </div>

            <div className="inline-flex w-fit items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 dark:border-border dark:bg-muted/30">
              {(["1s", "5s", "10s"] as TimebaseScale[]).map((tb) => (
                <button
                  key={tb}
                  type="button"
                  onClick={() => setTimebase(tb)}
                  className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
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

        <CardContent className="space-y-4 p-3.5 pt-0 sm:space-y-6 sm:p-6 sm:pt-0">
          {/* Graph 1: PPG (MAX30102/MAX30105) */}
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-teal-600" />
                <h3 className="truncate text-[11px] font-bold uppercase tracking-wider text-zinc-900 dark:text-foreground sm:text-xs">
                  PPG (Red &amp; IR Channels)
                </h3>
              </div>
              <span className="shrink-0 text-[10px] text-muted-foreground sm:text-[11px]">
                {ppgChartData.length} pts
              </span>
            </div>

            <div className="h-44 w-full min-w-0 rounded-xl border border-slate-100 bg-slate-50/40 p-1.5 dark:border-border dark:bg-muted/10 sm:h-56 sm:p-2">
              {ppgChartData.length === 0 ? (
                <div className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
                  No PPG data received yet. Sync with ESP32 or load a PPG CSV.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={ppgChartData}
                    margin={{ top: 6, right: 8, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="time" tick={{ fontSize: 10 }} minTickGap={24} />
                    <YAxis width={38} tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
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
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-2 w-2 shrink-0 rounded-full bg-indigo-600" />
                <h3 className="truncate text-[11px] font-bold uppercase tracking-wider text-zinc-900 dark:text-foreground sm:text-xs">
                  AD8232 ECG (Raw Stream)
                </h3>
              </div>
              <span className="shrink-0 text-[10px] text-muted-foreground sm:text-[11px]">
                {ecgChartData.length} pts
              </span>
            </div>

            <div className="h-44 w-full min-w-0 rounded-xl border border-slate-100 bg-slate-50/40 p-1.5 dark:border-border dark:bg-muted/10 sm:h-56 sm:p-2">
              {ecgChartData.length === 0 ? (
                <div className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
                  No ECG data received yet. Sync with ESP32 or load an ECG CSV.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={ecgChartData}
                    margin={{ top: 6, right: 8, left: -8, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="time" tick={{ fontSize: 10 }} minTickGap={24} />
                    <YAxis width={38} tick={{ fontSize: 10 }} domain={["auto", "auto"]} />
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
      <Card className="min-w-0 border-slate-200 bg-white shadow-sm dark:border-border dark:bg-card">
        <CardHeader className="p-3.5 pb-3 sm:p-6 sm:pb-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-600 dark:bg-teal-950/60 dark:text-teal-400">
                <BrainCircuit className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <CardTitle className="text-sm font-bold text-zinc-900 dark:text-foreground sm:text-base">
                  ECG &amp; PPG ML Pipeline
                </CardTitle>
                <CardDescription className="text-[11px] text-muted-foreground sm:text-xs">
                  Segments 187-sample windows to /predict_ecg &amp; /predict_hemoglobin
                </CardDescription>
              </div>
            </div>

            {mlMeta && (
              <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 dark:border-teal-800 dark:bg-teal-950/40 dark:text-teal-300">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                {mlMeta.ecgWindowsSent ? `${mlMeta.ecgWindowsSent}×187 ECG` : ""}
                {mlMeta.ecgWindowsSent && mlMeta.ppgWindowsSent ? " · " : ""}
                {mlMeta.ppgWindowsSent ? `${mlMeta.ppgWindowsSent}×187 PPG` : ""}
              </span>
            )}
          </div>
        </CardHeader>

        <CardContent className="space-y-4 p-3.5 pt-0 sm:space-y-5 sm:p-6 sm:pt-0">
          <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-3 dark:border-border dark:bg-muted/20 sm:gap-4 sm:p-4 lg:grid-cols-12">
            {/* Source Selection */}
            <div className="min-w-0 space-y-2 lg:col-span-5">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:text-[11px]">
                Data Input for ML Pipeline
              </label>
              <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap">
                {(
                  [
                    { id: "live", label: "Live Stream" },
                    { id: "recording", label: "Saved CSV" },
                    { id: "upload", label: "Upload CSV" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMlSourceMode(tab.id)}
                    className={`min-h-[40px] rounded-lg px-2 py-1.5 text-center text-xs font-semibold transition-colors sm:min-h-[34px] sm:px-2.5 ${
                      mlSourceMode === tab.id
                        ? "bg-teal-600 text-white shadow-xs"
                        : "border border-slate-200 bg-white text-zinc-600 hover:bg-slate-100 dark:border-border dark:bg-card dark:text-zinc-300"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {mlSourceMode === "live" && (
                <div className="space-y-1.5 pt-0.5">
                  <p className="text-xs text-muted-foreground">
                    Live buffer: {rawEcgStream.length} ECG ({ecgWindowsReady}×187) ·{" "}
                    {rawPpgStream.length} PPG ({ppgWindowsReady}×187)
                  </p>
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300">
                    <input
                      type="checkbox"
                      checked={autoSendMl}
                      onChange={(e) => setAutoSendMl(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                    />
                    <span>Auto-send to ML API every 187 samples</span>
                  </label>
                </div>
              )}

              {mlSourceMode === "recording" && (
                <div className="flex min-w-0 items-center gap-2 pt-0.5">
                  <select
                    value={selectedRecording}
                    onChange={(e) => setSelectedRecording(e.target.value)}
                    className="min-h-[44px] min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-800 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground sm:min-h-[38px]"
                  >
                    {recordings.length === 0 ? (
                      <option value="">No CSV recordings found</option>
                    ) : (
                      recordings.map((rec) => (
                        <option key={rec.name} value={rec.name}>
                          {rec.name} ({rec.sampleCount} · {rec.windowCount}×187)
                        </option>
                      ))
                    )}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={refreshRecordings}
                    className="min-h-[44px] shrink-0 px-3 text-xs sm:min-h-[38px]"
                    title="Refresh recordings"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </Button>
                </div>
              )}

              {mlSourceMode === "upload" && (
                <div className="pt-0.5">
                  <label className="flex min-h-[44px] cursor-pointer items-center justify-between rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs text-zinc-600 hover:border-teal-500 dark:border-border dark:bg-background dark:text-muted-foreground">
                    <span className="flex min-w-0 items-center gap-2">
                      <Upload className="h-4 w-4 shrink-0 text-teal-600" />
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
            <div className="min-w-0 space-y-1.5 lg:col-span-4">
              <label className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground sm:text-[11px]">
                ML API Base URL
              </label>
              <input
                type="url"
                value={mlBaseUrl}
                onChange={(e) => setMlBaseUrl(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono text-zinc-800 focus:border-teal-500 focus:outline-none dark:border-border dark:bg-background dark:text-foreground sm:min-h-[38px] sm:text-xs"
              />
              <p className="truncate text-[11px] text-muted-foreground">
                <code>/predict_ecg</code> &amp; <code>/predict_hemoglobin</code>
              </p>
            </div>

            {/* Run Buttons */}
            <div className="flex flex-col justify-end gap-2 lg:col-span-3">
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  disabled={
                    isRunningMl ||
                    (mlSourceMode === "live" && ecgWindowsReady === 0) ||
                    (mlSourceMode === "recording" && !selectedRecording) ||
                    (mlSourceMode === "upload" && !uploadedCsvFile)
                  }
                  onClick={() => handleRunMl("ecg")}
                  className="min-h-[44px] gap-1.5 bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 sm:min-h-[38px]"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>ECG ML</span>
                </Button>
                <Button
                  type="button"
                  disabled={
                    isRunningMl ||
                    (mlSourceMode === "live" && ppgWindowsReady === 0) ||
                    (mlSourceMode === "recording" && !selectedRecording) ||
                    (mlSourceMode === "upload" && !uploadedCsvFile)
                  }
                  onClick={() => handleRunMl("ppg")}
                  className="min-h-[44px] gap-1.5 bg-teal-600 text-xs font-semibold text-white hover:bg-teal-700 sm:min-h-[38px]"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>PPG ML</span>
                </Button>
              </div>
              <Button
                type="button"
                variant="outline"
                disabled={
                  isRunningMl ||
                  (mlSourceMode === "live" &&
                    ecgWindowsReady === 0 &&
                    ppgWindowsReady === 0) ||
                  (mlSourceMode === "recording" && !selectedRecording) ||
                  (mlSourceMode === "upload" && !uploadedCsvFile)
                }
                onClick={() => handleRunMl("both")}
                className="min-h-[44px] w-full gap-1.5 text-xs font-semibold sm:min-h-[38px]"
              >
                <Sparkles className="h-3.5 w-3.5 text-teal-600" />
                <span>
                  {isRunningMl ? "Running Inference..." : "Run Both Models"}
                </span>
              </Button>
            </div>
          </div>

          {/* Results Grid */}
          <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2 lg:gap-4">
            {/* ECG Arrhythmia Output */}
            <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 dark:border-border dark:bg-muted/10 sm:p-4">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Heart className="h-4 w-4 shrink-0 text-rose-500" />
                  <h4 className="truncate text-xs font-bold text-zinc-900 dark:text-foreground sm:text-sm">
                    ECG Arrhythmia Classifier
                  </h4>
                </div>
                <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-muted dark:text-muted-foreground">
                  187 / beat
                </span>
              </div>

              {ecgMlError && (
                <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/30 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{ecgMlError}</span>
                </div>
              )}

              {!ecgMlError && !ecgMlResult && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  No ECG ML output yet. Collect at least 187 ECG samples or load a CSV to run inference.
                </p>
              )}

              {ecgMlResult && (
                <div className="space-y-2.5">
                  <div className="rounded-lg border border-slate-100 bg-white p-3 dark:border-border dark:bg-card">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Classification Output
                    </p>
                    <p className="mt-0.5 text-base font-extrabold text-zinc-900 dark:text-foreground">
                      {ecgSummaryLabel}
                    </p>
                  </div>
                  <details className="text-[11px] text-muted-foreground">
                    <summary className="cursor-pointer py-1 font-semibold hover:text-foreground">
                      View raw JSON response
                    </summary>
                    <pre className="mt-2 max-h-40 max-w-full overflow-auto rounded-lg bg-zinc-950 p-2.5 text-[11px] text-emerald-300">
                      {JSON.stringify(ecgMlResult, null, 2)}
                    </pre>
                  </details>
                </div>
              )}
            </div>

            {/* PPG Hemoglobin Output */}
            <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 dark:border-border dark:bg-muted/10 sm:p-4">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Droplets className="h-4 w-4 shrink-0 text-teal-600" />
                  <h4 className="truncate text-xs font-bold text-zinc-900 dark:text-foreground sm:text-sm">
                    PPG Hemoglobin Estimation
                  </h4>
                </div>
                <span className="shrink-0 rounded bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-zinc-600 dark:bg-muted dark:text-muted-foreground">
                  Red + IR (187)
                </span>
              </div>

              {ppgMlError && (
                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words">{ppgMlError}</span>
                </div>
              )}

              {!ppgMlError && !ppgMlResult && (
                <p className="text-xs leading-relaxed text-muted-foreground">
                  No PPG ML output yet. Collect at least 187 paired Red/IR samples or load a PPG CSV to estimate Hemoglobin.
                </p>
              )}

              {ppgMlResult && (
                <div className="space-y-2.5">
                  <div className="rounded-lg border border-slate-100 bg-white p-3 dark:border-border dark:bg-card">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Estimated Hemoglobin (tHb)
                    </p>
                    <p className="mt-0.5 text-xl font-extrabold text-teal-700 dark:text-teal-400">
                      {Array.isArray(ppgMlResult.predictions) &&
                      ppgMlResult.predictions[0]
                        ? `${ppgMlResult.predictions[0].hemoglobin_g_dL} ${
                            ppgMlResult.predictions[0].unit || "g/dL"
                          }`
                        : "—"}
                    </p>
                  </div>
                  <details className="text-[11px] text-muted-foreground">
                    <summary className="cursor-pointer py-1 font-semibold hover:text-foreground">
                      View raw JSON response
                    </summary>
                    <pre className="mt-2 max-h-40 max-w-full overflow-auto rounded-lg bg-zinc-950 p-2.5 text-[11px] text-emerald-300">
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
