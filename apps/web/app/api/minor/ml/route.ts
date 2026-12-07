import { NextRequest, NextResponse } from "next/server";
import fs from "fs/promises";
import path from "path";

const DEFAULT_ML_BASE_URL =
  "https://interspatial-florentina-nonsecludedly.ngrok-free.dev";
const WINDOW_SIZE = 187;

function getRecordingsDir() {
  return path.join(process.cwd(), "app", "minor", "ecg_receiver", "recordings");
}

function segmentWindows(samples: number[], windowSize = WINDOW_SIZE): number[][] {
  if (samples.length < windowSize) return [];
  const windows: number[][] = [];
  for (let i = 0; i + windowSize <= samples.length; i += windowSize) {
    windows.push(samples.slice(i, i + windowSize));
  }
  return windows;
}

function parseCsvTelemetry(csvText: string): {
  ecgSamples: number[];
  redSamples: number[];
  irSamples: number[];
  headers: string[];
} {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    return { ecgSamples: [], redSamples: [], irSamples: [], headers: [] };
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
      const val = Number(cols[ecgIdx].trim());
      if (Number.isFinite(val)) ecgSamples.push(val);
    }
    if (redIdx !== -1 && irIdx !== -1 && cols[redIdx] !== undefined && cols[irIdx] !== undefined) {
      const rVal = Number(cols[redIdx].trim());
      const iVal = Number(cols[irIdx].trim());
      if (Number.isFinite(rVal) && Number.isFinite(iVal)) {
        redSamples.push(rVal);
        irSamples.push(iVal);
      }
    }
  }

  return { ecgSamples, redSamples, irSamples, headers };
}

async function readSafeRecording(filename: string): Promise<string> {
  const safeName = path.basename(filename);
  if (safeName !== filename || !safeName.endsWith(".csv")) {
    throw new Error("Invalid recording filename");
  }
  const fullPath = path.join(getRecordingsDir(), safeName);
  return fs.readFile(fullPath, "utf-8");
}

async function callMlEndpoint(url: string, payload: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "ngrok-skip-browser-warning": "true",
    },
    body: JSON.stringify(payload),
    cache: "no-store",
  });

  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { raw: text };
  }

  if (!res.ok) {
    const detail =
      parsed && typeof parsed === "object" && "detail" in parsed
        ? String((parsed as { detail: unknown }).detail)
        : text || res.statusText;
    throw new Error(`HTTP ${res.status} (${url}): ${detail}`);
  }

  return parsed;
}

export async function GET(req: NextRequest) {
  try {
    const fileParam = req.nextUrl.searchParams.get("file");
    const recordingsDir = getRecordingsDir();

    if (fileParam) {
      const csvText = await readSafeRecording(fileParam);
      const { ecgSamples, redSamples, irSamples } = parseCsvTelemetry(csvText);
      const ecgWindows = segmentWindows(ecgSamples);
      const ppgWindowsCount = Math.min(
        segmentWindows(redSamples).length,
        segmentWindows(irSamples).length
      );

      return NextResponse.json({
        success: true,
        file: fileParam,
        sampleCount: ecgSamples.length || Math.min(redSamples.length, irSamples.length),
        windowCount: ecgWindows.length || ppgWindowsCount,
        hasEcg: ecgSamples.length >= WINDOW_SIZE,
        hasPpg: Math.min(redSamples.length, irSamples.length) >= WINDOW_SIZE,
        ecgPreview: ecgSamples.slice(0, 300),
      });
    }

    let entries: string[] = [];
    try {
      entries = await fs.readdir(recordingsDir);
    } catch {
      return NextResponse.json({ success: true, recordings: [] });
    }

    const csvFiles = entries.filter((f) => f.endsWith(".csv"));
    const recordings = await Promise.all(
      csvFiles.map(async (name) => {
        const fullPath = path.join(recordingsDir, name);
        const stat = await fs.stat(fullPath);
        const content = await fs.readFile(fullPath, "utf-8");
        const { ecgSamples, redSamples, irSamples } = parseCsvTelemetry(content);
        const ecgWindows = segmentWindows(ecgSamples);
        const ppgWindows = Math.min(
          segmentWindows(redSamples).length,
          segmentWindows(irSamples).length
        );
        return {
          name,
          sizeBytes: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          sampleCount: ecgSamples.length || Math.min(redSamples.length, irSamples.length),
          windowCount: ecgWindows.length || ppgWindows,
          hasEcg: ecgSamples.length >= WINDOW_SIZE,
          hasPpg: Math.min(redSamples.length, irSamples.length) >= WINDOW_SIZE,
        };
      })
    );

    recordings.sort(
      (a, b) => new Date(b.modifiedAt).getTime() - new Date(a.modifiedAt).getTime()
    );

    return NextResponse.json({ success: true, recordings });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to list recordings";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const mode: "ecg" | "ppg" | "both" = body.mode || "both";
    const ecgBaseUrl = String(body.ecgBaseUrl || body.baseUrl || DEFAULT_ML_BASE_URL).replace(/\/+$/, "");
    const ppgBaseUrl = String(body.ppgBaseUrl || body.baseUrl || DEFAULT_ML_BASE_URL).replace(/\/+$/, "");
    const maxWindows = Number(body.maxWindows) > 0 ? Number(body.maxWindows) : 0;

    let beats: number[][] | undefined = Array.isArray(body.beats) ? body.beats : undefined;
    let redChannel: number[][] | undefined = Array.isArray(body.red_channel)
      ? body.red_channel
      : undefined;
    let irChannel: number[][] | undefined = Array.isArray(body.ir_channel)
      ? body.ir_channel
      : undefined;

    let ecgSamplesCount = beats ? beats.length * WINDOW_SIZE : 0;
    let ppgSamplesCount = redChannel ? redChannel.length * WINDOW_SIZE : 0;

    if (body.recordingFile) {
      const csvText = await readSafeRecording(String(body.recordingFile));
      const parsed = parseCsvTelemetry(csvText);

      if ((mode === "ecg" || mode === "both") && !beats) {
        ecgSamplesCount = parsed.ecgSamples.length;
        beats = segmentWindows(parsed.ecgSamples);
      }
      if ((mode === "ppg" || mode === "both") && (!redChannel || !irChannel)) {
        ppgSamplesCount = Math.min(parsed.redSamples.length, parsed.irSamples.length);
        const rWins = segmentWindows(parsed.redSamples);
        const iWins = segmentWindows(parsed.irSamples);
        const count = Math.min(rWins.length, iWins.length);
        redChannel = rWins.slice(0, count);
        irChannel = iWins.slice(0, count);
      }
    }

    if (maxWindows > 0) {
      if (beats) beats = beats.slice(0, maxWindows);
      if (redChannel) redChannel = redChannel.slice(0, maxWindows);
      if (irChannel) irChannel = irChannel.slice(0, maxWindows);
    }

    let ecgResult: unknown = null;
    let ppgResult: unknown = null;
    let ecgError: string | null = null;
    let ppgError: string | null = null;

    if (mode === "ecg" || mode === "both") {
      if (!beats || beats.length === 0) {
        ecgError = `No ${WINDOW_SIZE}-sample ECG beat windows available for /predict_ecg.`;
      } else {
        try {
          ecgResult = await callMlEndpoint(`${ecgBaseUrl}/predict_ecg`, { beats });
        } catch (err: unknown) {
          ecgError = err instanceof Error ? err.message : "ECG inference failed";
        }
      }
    }

    if (mode === "ppg" || mode === "both") {
      if (!redChannel || !irChannel || redChannel.length === 0 || irChannel.length === 0) {
        ppgError = `No paired ${WINDOW_SIZE}-sample Red/IR PPG windows available for /predict_hemoglobin.`;
      } else {
        try {
          ppgResult = await callMlEndpoint(`${ppgBaseUrl}/predict_hemoglobin`, {
            red_channel: redChannel,
            ir_channel: irChannel,
          });
        } catch (err: unknown) {
          ppgError = err instanceof Error ? err.message : "PPG hemoglobin inference failed";
        }
      }
    }

    return NextResponse.json({
      success: Boolean(ecgResult || ppgResult),
      ecgResult,
      ppgResult,
      ecgError,
      ppgError,
      meta: {
        source: body.recordingFile || "payload",
        ecgSamples: ecgSamplesCount,
        ecgWindowsSent: beats?.length ?? 0,
        ppgSamples: ppgSamplesCount,
        ppgWindowsSent: redChannel?.length ?? 0,
      },
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to run ML inference";
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
