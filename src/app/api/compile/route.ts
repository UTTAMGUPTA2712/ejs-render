import { NextRequest, NextResponse } from "next/server";
import ejs from "ejs";

const MAX_PAYLOAD_SIZE = 5 * 1024 * 1024; // 5MB

export async function POST(req: NextRequest) {
  try {
    const contentLength = req.headers.get("content-length");
    if (contentLength && parseInt(contentLength, 10) > MAX_PAYLOAD_SIZE) {
      return NextResponse.json({ error: "Payload too large. Maximum size is 5MB." }, { status: 413 });
    }

    const { template, data } = await req.json();

    if (typeof template !== "string") {
      return NextResponse.json({ error: "Invalid template format" }, { status: 400 });
    }

    let parsedData = {};
    if (data) {
      if (typeof data === "string") {
        try {
          parsedData = JSON.parse(data);
        } catch (e) {
          return NextResponse.json({ error: "Invalid JSON data" }, { status: 400 });
        }
      } else if (typeof data === "object") {
        parsedData = data;
      }
    }

    const html = ejs.render(template, parsedData);

    return NextResponse.json({ html });
  } catch (error: any) {
    return NextResponse.json({ error: error.message || "Failed to compile template" }, { status: 500 });
  }
}
