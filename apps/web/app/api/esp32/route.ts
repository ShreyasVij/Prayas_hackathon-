import { NextRequest, NextResponse } from "next/server";
import {
  getEsp32Session,
  ingestRawEsp32Payload,
  resetEsp32Session,
} from "./store";

export async function GET() {
  return NextResponse.json({
    success: true,
    data: getEsp32Session(),
  });
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";
    let body: unknown;

    if (contentType.includes("application/json")) {
      body = await req.json();
    } else {
      body = await req.text();
    }

    if (
      body &&
      typeof body === "object" &&
      "action" in body &&
      (body as { action?: string }).action === "reset"
    ) {
      const fresh = resetEsp32Session();
      return NextResponse.json({
        success: true,
        message: "ESP32 session cleared.",
        data: fresh,
      });
    }

    const stats = ingestRawEsp32Payload(body);

    return NextResponse.json({
      success: true,
      message: "ESP32 ECG/PPG telemetry ingested.",
      stats,
      data: getEsp32Session(),
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Failed to process ESP32 packet";
    return NextResponse.json(
      { success: false, error: message },
      { status: 400 }
    );
  }
}

export async function DELETE() {
  const fresh = resetEsp32Session();
  return NextResponse.json({
    success: true,
    message: "ESP32 session reset.",
    data: fresh,
  });
}
