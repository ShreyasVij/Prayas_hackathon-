export type ESP32Status =
  | "Disconnected"
  | "Connecting"
  | "Connected"
  | "Receiving Data"
  | "Connection Failed";

export interface StoredECGSample {
  sampleNumber: number;
  timestamp: string;
  time: number;
  label: string;
  ecg: number;
}

export interface StoredPPGSample {
  sampleNumber: number;
  timestamp: string;
  time: number;
  label: string;
  red: number;
  ir: number;
}

export interface Esp32SessionState {
  sessionId: string;
  startedAt: string;
  timestamp: string | null;
  deviceId: string | null;
  deviceHost: string | null;
  devicePort: number | null;
  status: ESP32Status;
  lastError: string | null;
  totalEcgSamples: number;
  totalPpgSamples: number;
  droppedSamples: number;
  samplingRateHz: number | null;
  ecgSamples: StoredECGSample[];
  ppgSamples: StoredPPGSample[];
  metrics: {
    heartRate: number | null;
    spo2: number | null;
    thb: number | null;
    rrInterval: number | null;
  };
  mlPredictions: {
    ecgPrediction: Record<string, unknown> | null;
    ppgPrediction: Record<string, unknown> | null;
    lastRecordingFile: string | null;
    updatedAt: string | null;
  };
}

const MAX_BUFFER_SAMPLES = 2000;

function createCleanState(): Esp32SessionState {
  const now = new Date().toISOString();
  return {
    sessionId: `SES-${Date.now()}`,
    startedAt: now,
    timestamp: null,
    deviceId: null,
    deviceHost: null,
    devicePort: null,
    status: "Disconnected",
    lastError: null,
    totalEcgSamples: 0,
    totalPpgSamples: 0,
    droppedSamples: 0,
    samplingRateHz: null,
    ecgSamples: [],
    ppgSamples: [],
    metrics: {
      heartRate: null,
      spo2: null,
      thb: null,
      rrInterval: null,
    },
    mlPredictions: {
      ecgPrediction: null,
      ppgPrediction: null,
      lastRecordingFile: null,
      updatedAt: null,
    },
  };
}

let sessionState: Esp32SessionState = createCleanState();
let sessionStartMs = Date.now();

export function getEsp32Session(): Esp32SessionState {
  return sessionState;
}

export function resetEsp32Session(): Esp32SessionState {
  sessionStartMs = Date.now();
  sessionState = createCleanState();
  return sessionState;
}

export function setEsp32ConnectionState(
  status: ESP32Status,
  opts?: { host?: string | null; port?: number | null; error?: string | null; deviceId?: string | null }
): Esp32SessionState {
  sessionState.status = status;
  if (opts?.host !== undefined) sessionState.deviceHost = opts.host;
  if (opts?.port !== undefined) sessionState.devicePort = opts.port;
  if (opts?.error !== undefined) sessionState.lastError = opts.error;
  if (opts?.deviceId !== undefined) sessionState.deviceId = opts.deviceId;
  return sessionState;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Parse raw Wi-Fi text/JSON payload from ESP32 into validated ECG and PPG streams.
 * Strictly ignores temperature or non-ECG/PPG fields.
 */
export function ingestRawEsp32Payload(rawInput: unknown): {
  ecgAdded: number;
  ppgAdded: number;
  dropped: number;
} {
  let ecgAdded = 0;
  let ppgAdded = 0;
  let dropped = 0;
  const nowIso = new Date().toISOString();
  const relTime = () => Number(((Date.now() - sessionStartMs) / 1000).toFixed(3));

  const pushEcg = (val: number, ts?: string) => {
    sessionState.totalEcgSamples += 1;
    const t = relTime();
    sessionState.ecgSamples.push({
      sampleNumber: sessionState.totalEcgSamples,
      timestamp: ts || nowIso,
      time: t,
      label: `${t.toFixed(1)}s`,
      ecg: val,
    });
    if (sessionState.ecgSamples.length > MAX_BUFFER_SAMPLES) {
      sessionState.ecgSamples.splice(0, sessionState.ecgSamples.length - MAX_BUFFER_SAMPLES);
    }
    ecgAdded += 1;
  };

  const pushPpg = (red: number, ir: number, ts?: string) => {
    sessionState.totalPpgSamples += 1;
    const t = relTime();
    sessionState.ppgSamples.push({
      sampleNumber: sessionState.totalPpgSamples,
      timestamp: ts || nowIso,
      time: t,
      label: `${t.toFixed(1)}s`,
      red,
      ir,
    });
    if (sessionState.ppgSamples.length > MAX_BUFFER_SAMPLES) {
      sessionState.ppgSamples.splice(0, sessionState.ppgSamples.length - MAX_BUFFER_SAMPLES);
    }
    ppgAdded += 1;
  };

  const processObject = (obj: Record<string, unknown>) => {
    const ts = typeof obj.timestamp === "string" ? obj.timestamp : nowIso;

    // Optional ECG/PPG summary metrics (never temperature)
    const hr = toFiniteNumber(obj.heartRate ?? obj.hr);
    if (hr !== null && hr > 20 && hr < 250) {
      sessionState.metrics.heartRate = hr;
      sessionState.metrics.rrInterval = Math.round(60000 / hr);
    }
    const spo2 = toFiniteNumber(obj.spo2);
    if (spo2 !== null && spo2 > 50 && spo2 <= 100) {
      sessionState.metrics.spo2 = spo2;
    }
    const thb = toFiniteNumber(obj.thb);
    if (thb !== null && thb > 0 && thb < 30) {
      sessionState.metrics.thb = thb;
    }

    if (obj.ecgPrediction && typeof obj.ecgPrediction === "object") {
      sessionState.mlPredictions.ecgPrediction = obj.ecgPrediction as Record<string, unknown>;
      sessionState.mlPredictions.updatedAt = nowIso;
    }
    if (obj.ppgPrediction && typeof obj.ppgPrediction === "object") {
      sessionState.mlPredictions.ppgPrediction = obj.ppgPrediction as Record<string, unknown>;
      sessionState.mlPredictions.updatedAt = nowIso;
    }

    // ECG array or single value
    const ecgArr = obj.ecgSamples ?? obj.beats ?? obj.samples;
    if (Array.isArray(ecgArr)) {
      for (const item of ecgArr) {
        if (Array.isArray(item)) {
          for (const sub of item) {
            const n = toFiniteNumber(sub);
            if (n !== null) pushEcg(n, ts);
            else dropped += 1;
          }
        } else {
          const n = toFiniteNumber(item);
          if (n !== null) pushEcg(n, ts);
          else dropped += 1;
        }
      }
    } else {
      const singleEcg = obj.ecg ?? obj.ecgRaw ?? obj.raw_adc ?? obj.adc ?? obj.raw ?? obj.val;
      if (singleEcg !== undefined) {
        const n = toFiniteNumber(singleEcg);
        if (n !== null) pushEcg(n, ts);
        else dropped += 1;
      }
    }

    // PPG paired Red + IR arrays or single values
    const redArr = obj.red_channel ?? obj.ppgRed;
    const irArr = obj.ir_channel ?? obj.ppgIr;
    if (Array.isArray(redArr) && Array.isArray(irArr)) {
      const count = Math.min(redArr.length, irArr.length);
      for (let i = 0; i < count; i++) {
        const r = toFiniteNumber(redArr[i]);
        const ir = toFiniteNumber(irArr[i]);
        if (r !== null && ir !== null) pushPpg(r, ir, ts);
        else dropped += 1;
      }
    } else {
      const singleRed = obj.red ?? obj.redRaw ?? obj.ppg_red;
      const singleIr = obj.ir ?? obj.irRaw ?? obj.ppg_ir;
      if (singleRed !== undefined && singleIr !== undefined) {
        const r = toFiniteNumber(singleRed);
        const ir = toFiniteNumber(singleIr);
        if (r !== null && ir !== null) pushPpg(r, ir, ts);
        else dropped += 1;
      }
    }
  };

  if (typeof rawInput === "string") {
    const trimmed = rawInput.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        return ingestRawEsp32Payload(parsed);
      } catch {
        // Fall through to line-based parsing
      }
    }

    const lines = trimmed.split(/\r?\n/);
    for (const line of lines) {
      const clean = line.trim();
      if (!clean) continue;
      // Support "red,ir" or "ecg,red,ir" or single "2048"
      if (clean.includes(",")) {
        const parts = clean.split(",").map((p) => toFiniteNumber(p));
        if (parts.length === 2 && parts[0] !== null && parts[1] !== null) {
          pushPpg(parts[0], parts[1]);
        } else if (parts.length >= 3 && parts[0] !== null && parts[1] !== null && parts[2] !== null) {
          pushEcg(parts[0]);
          pushPpg(parts[1], parts[2]);
        } else {
          dropped += 1;
        }
      } else {
        const n = toFiniteNumber(clean);
        if (n !== null) {
          pushEcg(n);
        } else {
          dropped += 1;
        }
      }
    }
  } else if (Array.isArray(rawInput)) {
    for (const item of rawInput) {
      if (typeof item === "object" && item !== null) {
        processObject(item as Record<string, unknown>);
      } else {
        const n = toFiniteNumber(item);
        if (n !== null) pushEcg(n);
        else dropped += 1;
      }
    }
  } else if (typeof rawInput === "object" && rawInput !== null) {
    processObject(rawInput as Record<string, unknown>);
  }

  sessionState.droppedSamples += dropped;

  if (ecgAdded > 0 || ppgAdded > 0) {
    sessionState.timestamp = nowIso;
    sessionState.status = "Receiving Data";
    sessionState.lastError = null;
    const elapsedSec = Math.max(0.1, (Date.now() - sessionStartMs) / 1000);
    const total = Math.max(sessionState.totalEcgSamples, sessionState.totalPpgSamples);
    sessionState.samplingRateHz = Number((total / elapsedSec).toFixed(1));
  }

  return { ecgAdded, ppgAdded, dropped };
}
