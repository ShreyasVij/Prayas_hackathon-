export type ESP32ConnectionStatus =
  | "Disconnected"
  | "Connecting"
  | "Connected"
  | "Receiving Data"
  | "Connection Failed";

export interface PPGSample {
  time: number; // relative second
  timestamp: string; // ISO timestamp
  sampleNumber: number;
  label: string; // display label e.g. "1.2s"
  red: number; // Red channel photoplethysmogram
  ir: number; // Infrared channel photoplethysmogram
}

export interface ECGSample {
  time: number;
  timestamp: string;
  sampleNumber: number;
  label: string;
  ecg: number; // Raw or filtered ECG reading
}

export interface PhysiologicalMetrics {
  heartRate: number | null; // BPM
  spo2: number | null; // %
  thb: number | null; // g/dL (from PPG ML API)
  rrInterval: number | null; // ms
  samplingRateHz: number | null;
}

export type TimebaseScale = "1s" | "5s" | "10s";
export type FilterMode = "bandpass" | "raw";

export interface RecordingFileInfo {
  name: string;
  sizeBytes: number;
  modifiedAt: string;
  sampleCount: number;
  windowCount: number;
  hasEcg: boolean;
  hasPpg: boolean;
}

export interface PPGHemoglobinPredictionItem {
  hemoglobin_g_dL: number;
  unit?: string;
  [key: string]: unknown;
}

export interface PPGHemoglobinResponse {
  status?: string;
  total_samples?: number;
  predictions?: PPGHemoglobinPredictionItem[];
  [key: string]: unknown;
}

export interface ECGArrhythmiaResponse {
  status?: string;
  total_beats?: number;
  predictions?: Array<string | number | Record<string, unknown>>;
  prediction?: string | number;
  label?: string;
  class_name?: string;
  confidence?: number;
  probabilities?: Record<string, number>;
  [key: string]: unknown;
}

export interface MLInferenceMeta {
  source: string;
  ecgSamples?: number;
  ecgWindowsSent?: number;
  ppgSamples?: number;
  ppgWindowsSent?: number;
}
